import type { SaveInput, SettingsPatch } from '@shared/types'
import { ask } from './ai/ask'
import { Enricher } from './ai/enricher'
import { Boards } from './boards'
import type { Engine, EngineOptions } from './contract'
import { openDatabase } from './database'
import { Library } from './library'
import { MediaStore, isItemId, mimeByExt } from './media'
import { directNetwork, fetchNetwork, type PageNetwork } from './page/network'
import { PageReader } from './page/reader'
import { saveItem } from './save'
import { Search } from './search'
import { SettingsStore } from './settings'
import { Vectors } from './vectors'

export interface EngineInternals {
  network?: Partial<PageNetwork>
  aiBackoffMs?: readonly number[]
  pageBackoffMs?: readonly number[]
}

const minMsBetweenChanges = 100
const purgeEveryMs = 6 * 60 * 60 * 1000
const aiSettingNames = ['aiEnabled', 'aiBaseUrl', 'aiModel', 'embedModel'] as const

export async function openEngine(options: EngineOptions, internals: EngineInternals = {}): Promise<Engine> {
  const db = openDatabase(options.dir)
  const media = new MediaStore(options.dir)
  const library = new Library(db)
  const boards = new Boards(db, library)
  const settings = new SettingsStore(db, options.secrets)
  const vectors = new Vectors(db)
  const network = { ...(options.fetch ? fetchNetwork(options.fetch) : directNetwork), ...internals.network }

  const changes = coalesced(options.onLibraryChange)
  const enricher = new Enricher({
    library,
    media,
    vectors,
    settings,
    fetcher: options.fetch ?? fetch,
    backoffMs: internals.aiBackoffMs ?? [2_000, 8_000, 30_000, 90_000],
    changed: changes.report
  })
  const pages = new PageReader({
    library,
    boards,
    media,
    network,
    decodeImage: options.decodeImage,
    backoffMs: internals.pageBackoffMs ?? [2_000, 10_000],
    finished() {
      changes.report()
      enricher.wake()
    }
  })
  const search = new Search(db, library, vectors, enricher)
  const savesInProgress = new Set<Promise<unknown>>()

  const purge = async () => {
    for (const { id, ext } of library.removeExpired()) if (ext) await media.remove(id, ext)
  }
  await purge()
  media.removeStrays(library.storedPictures(), library.startedAt())
  const purging = setInterval(() => void purge().catch(() => undefined), purgeEveryMs)
  purging.unref()

  const save = async (input: SaveInput) => {
    const row = await saveItem(input, {
      library,
      media,
      decodeImage: options.decodeImage,
      startingAiState: () => enricher.startingAiState()
    })
    if (input.boardId && boards.exists(input.boardId)) boards.add(input.boardId, [row.id])
    changes.report()
    pages.wake()
    enricher.wake()
    return library.item(row.id)!
  }

  let closed: Promise<void> | null = null
  const close = async () => {
    clearInterval(purging)
    await Promise.all([pages.stop(), enricher.stop(), Promise.allSettled(savesInProgress)])
    changes.stop()
    db.close()
  }

  enricher.startOver()
  pages.wake()

  return {
    query: (query) => search.query(query),
    get: async (id) => library.item(id),
    similar: async (id, limit = 12) => search.similar(id, limit),
    mostUsedTags: async (limit = 30) => library.mostUsedTags(limit),

    async ask(question) {
      const { aiEnabled, hasKey } = settings.read()
      if (!hasKey) throw new Error('Add a key in settings to ask questions.')
      if (!aiEnabled) throw new Error('Turn on AI in settings to ask questions.')
      const { error } = settings.key()
      if (error) throw new Error(error)
      if (!question.trim()) throw new Error('Type a question first.')
      return ask(enricher.client()!, search, question.trim().slice(0, 1000))
    },

    save(input) {
      const saving = closed ? Promise.reject(new Error('Magpie is closing.')) : save(input)
      savesInProgress.add(saving)
      void saving.catch(() => undefined).finally(() => savesInProgress.delete(saving))
      return saving
    },
    async update(id, patch) {
      library.edit(id, patch)
      changes.report()
      enricher.wake()
      return library.item(id)!
    },
    async moveToBin(ids) {
      library.setBinned(ids, Date.now())
      changes.report()
    },
    async restoreFromBin(ids) {
      library.setBinned(ids, null)
      changes.report()
      pages.wake()
      enricher.wake()
    },
    async retryAi(id) {
      enricher.openLockedKeyAgain()
      const row = library.visibleRow(id)
      const readAgain = row.page === 'failed' || (row.page === 'read' && !row.media_ext)
      library.change(row.seq, {
        ...enricher.startingAiState(),
        page: readAgain ? 'pending' : row.page
      })
      changes.report()
      pages.wake()
      enricher.wake()
    },

    boards: async () => boards.list(),
    board: async (id) => boards.detail(id),
    async createBoard(name, itemIds = []) {
      const board = boards.create(name, itemIds)
      changes.report()
      return board
    },
    async renameBoard(id, name) {
      boards.rename(id, name)
      changes.report()
    },
    async deleteBoardKeepingItems(id) {
      boards.delete(id)
      changes.report()
    },
    async addToBoard(id, itemIds) {
      boards.add(id, itemIds)
      changes.report()
    },
    async removeFromBoard(id, itemIds) {
      boards.remove(id, itemIds)
      changes.report()
    },
    async setPlacements(id, placements) {
      boards.setPlacements(id, placements)
      changes.report()
    },

    settings: async () => settings.read(),
    async updateSettings(patch: SettingsPatch) {
      const before = settings.read()
      const updated = settings.update(patch)
      if (patch.aiKey !== undefined || aiSettingNames.some((name) => updated[name] !== before[name])) {
        if (enricher.client()) library.retryFailedAi()
        enricher.startOver()
        changes.report()
      }
      return updated
    },
    async checkAiConnection() {
      enricher.openLockedKeyAgain()
      const client = enricher.clientEvenIfOff()
      if (!client) return { ok: false, error: settings.key().error || 'Add a key first.' }
      try {
        await Promise.all([
          client.chat({ system: 'Reply with the word ok.', content: 'ok', maxTokens: 16 }),
          client.embed('ok')
        ])
        return { ok: true }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : 'The AI service could not be reached.' }
      }
    },

    mediaFile(kind, id) {
      if (!isItemId(id)) return null
      const row = library.row(id)
      if (!row?.media_ext) return null
      return { path: media.path(kind, id, row.media_ext), mime: kind === 'thumb' ? mimeByExt.jpg : mimeByExt[row.media_ext] }
    },
    close: () => (closed ??= close())
  }
}

function coalesced(notify: () => void): { report(): void; stop(): void } {
  let lastSent = -Infinity
  let timer: NodeJS.Timeout | null = null
  return {
    report() {
      timer ??= setTimeout(
        () => {
          timer = null
          lastSent = performance.now()
          notify()
        },
        Math.max(0, lastSent + minMsBetweenChanges - performance.now())
      )
    },
    stop() {
      clearTimeout(timer ?? undefined)
    }
  }
}
