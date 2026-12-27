import type { SaveInput, SettingsPatch } from '@shared/types'
import { ask } from './ai/ask'
import { checkConnection } from './ai/check'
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
import { canSignIn, noSignIn, SettingsStore } from './settings'
import { ChatGptSession } from './signin/session'
import { SignIn } from './signin/signin'
import { Vectors } from './vectors'

export interface EngineInternals {
  network?: Partial<PageNetwork>
  aiBackoffMs?: readonly number[]
  pageBackoffMs?: readonly number[]
  signInLimitMs?: number
  limitRetryMs?: number
}

const minMsBetweenChanges = 100
const purgeEveryMs = 6 * 60 * 60 * 1000
const signInLimitMs = 10 * 60 * 1000
const limitRetryMs = 30 * 60 * 1000
const aiSettingNames = ['aiEnabled', 'aiProvider', 'aiAccess', 'aiBaseUrl', 'aiModel', 'embedModel'] as const

export async function openEngine(options: EngineOptions, internals: EngineInternals = {}): Promise<Engine> {
  const db = openDatabase(options.dir)
  const media = new MediaStore(options.dir)
  const library = new Library(db)
  const boards = new Boards(db, library)
  const settings = new SettingsStore(db, options.secrets, options.privateAi)
  const vectors = new Vectors(db)
  const network = { ...(options.fetch ? fetchNetwork(options.fetch) : directNetwork), ...internals.network }

  const changes = coalesced(options.onLibraryChange)
  const fetcher = options.fetch ?? fetch
  const chatGptSession = new ChatGptSession(fetcher, settings, () => enricher.showWhatBlocksAi())
  const signIn = new SignIn({
    fetcher,
    settings,
    openInBrowser: options.openInBrowser,
    limitMs: internals.signInLimitMs ?? signInLimitMs
  })
  const enricher: Enricher = new Enricher({
    library,
    media,
    vectors,
    settings,
    fetcher,
    chatGptSession,
    limitRetryMs: internals.limitRetryMs ?? limitRetryMs,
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
  const workInProgress = new Set<Promise<unknown>>()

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
    signIn.cancel()
    await Promise.all([pages.stop(), enricher.stop(), Promise.allSettled(workInProgress)])
    await chatGptSession.idle()
    changes.stop()
    db.close()
  }

  const untilClosed = <T>(work: () => Promise<T>): Promise<T> => {
    const working = closed ? Promise.reject(new Error('Crumbs is closing.')) : work()
    workInProgress.add(working)
    void working.catch(() => undefined).finally(() => workInProgress.delete(working))
    return working
  }
  const useNewAiSettings = () => {
    if (enricher.client()) library.retryFailedAi()
    enricher.startOver()
    changes.report()
    return settings.read()
  }

  enricher.startOver()
  pages.wake()

  return {
    query: (query) => search.query(query),
    get: async (id) => library.item(id),
    similar: async (id, limit = 12) => search.similar(id, limit),
    mostUsedTags: async (limit = 30) => library.mostUsedTags(limit),

    async ask(question) {
      const missing = settings.missingForAi()
      if (missing) throw new Error(missing)
      if (!settings.read().aiEnabled) throw new Error('Turn on AI in Settings to ask questions.')
      const { error } = settings.credential()
      if (error) throw new Error(error)
      if (!question.trim()) throw new Error('Type a question first.')
      return ask(enricher.client()!, search, question.trim().slice(0, 1000))
    },

    save: (input) => untilClosed(() => save(input)),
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
      enricher.tryAgain()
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
        useNewAiSettings()
      }
      return updated
    },
    signInToAi(provider) {
      if (!canSignIn(provider)) return Promise.reject(new Error(noSignIn(provider)))
      return untilClosed(async () => {
        await signIn.start(provider)
        return useNewAiSettings()
      })
    },
    cancelAiSignIn: async () => signIn.cancel(),
    signOutOfAi: (provider) =>
      untilClosed(async () => {
        if (!canSignIn(provider)) throw new Error(noSignIn(provider))
        await chatGptSession.idle()
        const account = provider === 'openai' ? settings.chatGptAccount() : null
        settings.forgetAccount(provider)
        const updated = useNewAiSettings()
        if (account) await chatGptSession.revoke(account)
        return updated
      }),
    async checkAiConnection() {
      enricher.tryAgain()
      const client = enricher.clientEvenIfOff()
      if (!client) return { ok: false, error: settings.credential().error || settings.missingForAi() }
      try {
        await checkConnection(client)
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
