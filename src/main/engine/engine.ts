import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Query, SaveInput, Settings, SettingsPatch } from '@shared/types'
import { AgentChanges } from './agent-changes'
import { ask } from './ai/ask'
import { checkConnection } from './ai/check'
import { findModels } from './ai/models'
import { Enricher } from './ai/enricher'
import { Boards } from './boards'
import { LibraryChanges } from './chat/changes'
import { Chats } from './chat/chats'
import { Overview } from './chat/overview'
import type { Engine, EngineOptions } from './contract'
import { databasePath, openDatabase } from './database'
import { mimeSafeToServe } from './filetypes'
import { FileTexts } from './files/reader'
import { Scanner } from './indexing/scanner'
import { Hiding } from './hiding'
import { Library, type NewItem } from './library'
import { LocalSearch } from './local'
import { Marking } from './marking'
import { MediaStore, isItemId, mimeByExt, readPicture, type MediaExt, type Picture, type StoredFiles } from './media'
import { directNetwork, fetchNetwork, type PageNetwork } from './page/network'
import { PageReader } from './page/reader'
import { Privacy } from './privacy'
import { callers, Retrieval } from './retrieval/retrieve'
import type { Sources } from './retrieval/rank'
import { tuning, type Tuning } from './retrieval/tuning'
import { saveItem } from './save'
import { canSignIn, noSignIn, SettingsStore } from './settings'
import { ChatGptSession } from './signin/session'
import { SignIn } from './signin/signin'
import { removeTaken, takenFrom } from './takenwords'
import { Styles } from './styles'
import { Vectors } from './vectors'

export interface EngineInternals {
  network?: Partial<PageNetwork>
  aiBackoffMs?: readonly number[]
  pageBackoffMs?: readonly number[]
  signInLimitMs?: number
  limitRetryMs?: number
  keepSignInMs?: number
  now?: () => number
  localRestShare?: number
  indexRetryMs?: readonly number[]
  tuning?: Tuning
  whenRanked?(wanted: Query, sources: Sources): void
  holdLimitMs?: number
}

const minMsBetweenChanges = 100
const purgeEveryMs = 6 * 60 * 60 * 1000
const lookForStylesEveryMs = 60 * 60 * 1000
const maxPagesAtOnce = 50
const localRestShare = 1.5
const indexRetryMs = [60_000, 60 * 60_000, 24 * 60 * 60_000]
const holdLimitMs = 2 * 60 * 1000
const signInLimitMs = 10 * 60 * 1000
const chatRetryMs = 1500
const limitRetryMs = 30 * 60 * 1000
const keepSignInMs = 2 * 60 * 1000
const aiSettingNames = ['aiEnabled', 'aiProvider', 'aiAccess', 'aiBaseUrl', 'aiModel', 'embedModel'] as const

export async function openEngine(options: EngineOptions, internals: EngineInternals = {}): Promise<Engine> {
  const db = openDatabase(options.dir)
  const media = new MediaStore(options.dir)
  const library = new Library(db, internals.now ?? Date.now)
  const privacy = new Privacy(library, internals.holdLimitMs ?? holdLimitMs, () => {
    pages.wake()
    enricher.wake()
  })
  const boards = new Boards(db, library)
  const settings = new SettingsStore(db, options.secrets, options.privateAi)
  const scanner = new Scanner(databasePath(options.dir))
  const vectors = new Vectors(db, scanner)
  const network = { ...(options.fetch ? fetchNetwork(options.fetch) : directNetwork), ...internals.network }

  const changes = coalesced(options.onLibraryChange)
  const fetcher = options.fetch ?? fetch
  const textChanged = () => {
    changes.report()
    local.wake()
  }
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
    privacy,
    settings,
    fetcher,
    chatGptSession,
    limitRetryMs: internals.limitRetryMs ?? limitRetryMs,
    backoffMs: internals.aiBackoffMs ?? [2_000, 8_000, 30_000, 90_000],
    changed: textChanged,
    waitsForSound: () => local.soundsToHearFirst()
  })
  const pages = new PageReader({
    library,
    boards,
    media,
    privacy,
    network,
    decodeImage: options.decodeImage,
    backoffMs: internals.pageBackoffMs ?? [2_000, 10_000],
    finished() {
      changes.report()
      enricher.wake()
      local.wake()
    }
  })
  const local = new LocalSearch({
    db,
    library,
    media,
    settings,
    scanner,
    reader: options.localReader,
    power: options.power,
    restShare: internals.localRestShare ?? localRestShare,
    retryAfterMs: internals.indexRetryMs ?? indexRetryMs,
    changed: changes.report,
    heard: (seq, hasNews) => enricher.heard(seq, hasNews)
  })
  const readSettings = (): Settings => ({ ...settings.read(), localSearch: local.state })
  const files = new FileTexts(library, media, textChanged)
  const retrieval = new Retrieval({ db, library, vectors, enricher, local, tuning: internals.tuning ?? tuning, whenRanked: internals.whenRanked, changed: changes.report })
  const styles = new Styles({ db, library, media, vectors, privacy, enricher, local, changed: changes.report })
  const overview = new Overview(db, styles)
  const edited = () => {
    textChanged()
    pages.wake()
    enricher.wake()
  }
  const libraryChanges = new LibraryChanges({
    db, library, boards, styles, overview, startingAiState: () => enricher.startingAiState(),
    changed() {
      if (!db.isTransaction) edited()
    }
  })
  let lastBin = Number(db.prepare("SELECT max(json_extract(change, '$.binnedAt')) AS at FROM agent_changes").get()!.at)
  const bin = (ids: string[]) => {
    lastBin = Math.max(library.now(), lastBin + 1)
    library.setBinned(ids, lastBin)
    return lastBin
  }
  const binned = () => {
    privacy.stopWhatIsNoLongerShared()
    changes.report()
  }
  const restored = () => {
    changes.report()
    pages.wake()
    enricher.wake()
    local.wake()
  }
  const agentChanges = new AgentChanges({
    db, library, boards, styles, overview, changes: libraryChanges, bin,
    changed(what, undo) {
      if (what === 'edited') edited()
      else if (what === 'binned' && undo) restored()
      else if (what === 'binned' || what === 'saved') binned()
      else changes.report()
    }
  })
  const chats = new Chats({
    db,
    library,
    media,
    boards,
    styles,
    retrieval,
    privacy,
    enricher,
    settings,
    retryMs: internals.aiBackoffMs?.[0] ?? chatRetryMs,
    changed: options.onChatMessage,
    overview,
    libraryChanges
  })
  const hiding = new Hiding({ db, library, agentChanges, chats, styles, startingAiState: () => enricher.startingAiState() })
  const marking = new Marking({
    library, media, decodeImage: options.decodeImage, isBlackIn: options.isBlackIn,
    forget: (row, picture, palette) => hiding.forget(row, picture, palette)
  })
  const workInProgress = new Set<Promise<unknown>>()

  const removeFiles = async (removed: StoredFiles[]) => {
    if (removed.length) agentChanges.forget(removed.map(({ id }) => id))
    for (const files of removed) await media.remove(files)
  }
  const purge = () => removeFiles(library.removeExpired())
  await purge()
  media.removeStrays(library.storedFiles(), library.startedAt())
  for (const { seq, id, ext } of library.picturesWithoutSize()) {
    const file = statSync(media.picturePath(id, { key: '', ext }), { throwIfNoEntry: false })
    if (file) library.setSize(seq, file.size)
  }
  const purging = setInterval(() => void purge().catch(() => undefined), purgeEveryMs)
  purging.unref()
  const lookingForStyles = setInterval(() => void untilClosed(() => styles.check()).catch(() => undefined), lookForStylesEveryMs)
  lookingForStyles.unref()

  const save = async <T>(input: SaveInput, insert: (item: NewItem) => T) => {
    const result = await saveItem(input, {
      now: library.now,
      media,
      decodeImage: options.decodeImage,
      startingAiState: () => enricher.startingAiState(),
      insert
    })
    changes.report()
    pages.wake()
    enricher.wake()
    local.wake()
    files.wake()
    return result
  }
  const saveOwn = (input: SaveInput, isHeld: boolean) => {
    return save(input, (item) => {
      if (isHeld) privacy.hold(item.id)
      const row = library.insert(item)
      if (input.boardId && boards.exists(input.boardId)) boards.add(input.boardId, [row.id])
      return library.item(row.id)!
    })
  }

  const findSame = async (bytes: Uint8Array) => {
    for (const { id, media_ext: ext, file_ext, binned_at } of library.ofSize(bytes.byteLength)) {
      if (!file_ext && !ext) continue
      const path = file_ext ? media.originalPath(id, file_ext) : media.picturePath(id, { key: '', ext: ext as MediaExt })
      const saved = await readFile(path).catch(() => null)
      if (saved?.equals(bytes)) return { id, isBinned: binned_at !== null }
    }
    return null
  }

  const addPages = async (id: string, pictures: readonly Uint8Array[]) => {
    const row = library.visibleRow(id)
    if (!row.media_ext) throw new Error('Pictures can only be added to something with a picture.')
    if (pictures.length > maxPagesAtOnce) throw new Error(`Add at most ${maxPagesAtOnce} pictures at once.`)
    const added: { key: string; picture: Picture }[] = []
    for (const bytes of pictures) added.push({ key: randomUUID(), picture: await readPicture(bytes, options.decodeImage) })
    try {
      for (const { key, picture } of added) await media.writePicture(id, key, picture)
      library.addPages(id, added)
    } catch (error) {
      await media.remove({ id, pictures: added.map(({ key, picture }) => ({ key, ext: picture.ext, thumbExt: picture.thumbExt })), originalExt: '' })
      throw error
    }
    changes.report()
    local.wake()
    return library.item(id)!
  }

  let closed: Promise<void> | null = null
  const keepingSignIn = setInterval(() => void chatGptSession.keepAlive(), internals.keepSignInMs ?? keepSignInMs)
  keepingSignIn.unref()

  const close = async () => {
    clearInterval(purging)
    clearInterval(lookingForStyles)
    clearInterval(keepingSignIn)
    signIn.cancel()
    retrieval.stop()
    privacy.close()
    await Promise.all([chats.close(), pages.stop(), enricher.stop(), local.stop(), files.stop(), Promise.allSettled(workInProgress)])
    await chatGptSession.idle()
    changes.stop()
    await scanner.close()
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
    return readSettings()
  }

  enricher.startOver()
  pages.wake()
  files.wake()
  await local.start()

  return {
    query: (query) => retrieval.retrieve(query, callers.person),
    async findShared(query) {
      const found = await retrieval.retrieve(query, callers.agent)
      return { ...found, items: found.items.map((item) => ({ ...item, hideNotice: null })) }
    },
    get: async (id) => library.item(id),
    async getShared(id) {
      const item = library.mayAllLeave([id]) ? library.item(id) : null
      return item && { ...item, hideNotice: null }
    },
    changeForAgent: async (agent, request) => agentChanges.change(agent, request),
    saveForAgent: (agent, input) => untilClosed(() => save(input, (item) => agentChanges.save(agent, input, item))),
    undoForAgent: async (id) => agentChanges.undo(id, true),
    agentActivity: async () => agentChanges.activity(),
    async undoAgentChange(id) {
      agentChanges.undo(id, false)
    },
    similar: (id, limit = 12) => retrieval.similar(id, limit, callers.person),
    mostUsedTags: async (limit = 30) => library.mostUsedTags(limit),

    async ask(question) {
      const missing = settings.missingForAi()
      if (missing) throw new Error(missing)
      if (!settings.read().aiEnabled) throw new Error('Turn on AI in Settings to ask questions.')
      const { error } = settings.credential()
      if (error) throw new Error(error)
      if (!question.trim()) throw new Error('Type a question first.')
      return ask(enricher.client()!, retrieval, privacy, question.trim().slice(0, 1000))
    },

    chats: async () => chats.list(),
    chat: async (id) => chats.detail(id),
    sendToChat: (question) => untilClosed(async () => chats.send(question)),
    retryChat: (chatId) => untilClosed(async () => chats.retry(chatId)),
    stopChat: (chatId) => chats.stop(chatId),
    undoChatChange: (chatId, changeId) => untilClosed(async () => chats.undo(chatId, changeId)),
    renameChat: async (id, title) => chats.rename(id, title),
    deleteChat: (id) => untilClosed(() => chats.delete(id)),

    save: (input) => untilClosed(() => saveOwn(input, false)),
    saveHeld: (input) => untilClosed(() => saveOwn(input, true)),
    findSame: (bytes) => untilClosed(() => findSame(bytes)),
    binnedSizes: async () => library.binnedSizes(),
    async moveToTop(id, at) {
      library.moveToTop(id, at)
      changes.report()
    },
    putOnDisk: () => untilClosed(async () => (db.prepare('PRAGMA wal_checkpoint(FULL)').get() as { busy: number }).busy === 0),
    holdAi: (id) => privacy.hold(id),
    releaseAi: (id) => privacy.release(id),
    async update(id, patch) {
      library.edit(id, patch, enricher.startingAiState())
      const { seq, is_private } = library.visibleRow(id)
      if (is_private) vectors.forget(seq)
      privacy.stopWhatIsNoLongerShared()
      edited()
      return library.item(id)!
    },
    async moveToBin(ids) {
      bin(ids)
      binned()
    },
    async restoreFromBin(ids) {
      library.setBinned(ids, null)
      restored()
    },
    deleteForever: (ids) =>
      untilClosed(async () => {
        const removed = library.removeFromBin(ids)
        changes.report()
        await removeFiles(removed)
      }),
    emptyBin: () =>
      untilClosed(async () => {
        const removed = library.emptyBin()
        changes.report()
        await removeFiles(removed)
      }),
    addPages: (id, pictures) => untilClosed(() => addPages(id, pictures)),
    markup: (id, page) => untilClosed(() => marking.read(id, page)),
    saveMarkup: (id, page, given) =>
      untilClosed(async () => {
        const saved = await marking.save(id, page, given)
        if (saved?.hasChangedHidden) {
          privacy.stopUsesOf(id)
          vectors.forget(library.keptRow(id).seq)
          enricher.wake()
        }
        textChanged()
        return saved
      }),
    startMarking(id) {
      privacy.startMarking(id)
      changes.report()
    },
    finishMarking(id) {
      privacy.finishMarking(id)
      changes.report()
    },
    closeHideNotice(id) {
      library.closeHideNotice(id)
      changes.report()
    },
    takenOff: (ownerId) => takenFrom(db, ownerId),
    putBackTaken(takenId) {
      const typedInstead = hiding.putBack(takenId)
      changes.report()
      return typedInstead
    },
    deleteTaken(takenId) {
      removeTaken(db, takenId)
      changes.report()
    },
    timesMarked: () => library.timesMarked,
    async retryAi(id) {
      const row = library.visibleRow(id)
      if (row.is_private) throw new Error('This item is private, so AI does not read it.')
      enricher.tryAgain()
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

    styles: async () => styles.list(),
    style: async (id) => styles.style(id),
    stylesForAgents: async () => styles.listForAgents(),
    async createStyle(name, itemIds) {
      const style = styles.create(name, itemIds)
      changes.report()
      return style
    },
    async updateStyle(id, patch) {
      const style = styles.update(id, patch)
      changes.report()
      return style
    },
    async deleteStyleKeepingItems(id) {
      styles.delete(id)
      changes.report()
    },
    async addToStyle(id, itemIds) {
      styles.add(id, itemIds)
      changes.report()
    },
    async removeFromStyle(id, itemIds) {
      styles.remove(id, itemIds)
      changes.report()
    },
    styleSuggestion: () => untilClosed(() => styles.suggestion()),
    async acceptStyle(suggestionId, choice) {
      const style = styles.accept(suggestionId, choice)
      changes.report()
      return style
    },
    async declineStyle(suggestionId, how) {
      styles.decline(suggestionId, how)
      changes.report()
    },
    async reopenStyle(suggestionId) {
      styles.reopen(suggestionId)
      changes.report()
    },

    storage: () =>
      untilClosed(async () => {
        const entries = await readdir(options.dir, { withFileTypes: true, recursive: true })
        const files = entries.filter((entry) => entry.isFile())
        const stats = await Promise.all(files.map(({ parentPath, name }) => stat(join(parentPath, name)).catch(() => null)))
        const bytes = stats.reduce((sum, file) => sum + (file?.size ?? 0), 0)
        return { bytes, items: library.count(), dir: options.dir }
      }),

    localSearchStatus: async () => local.status(),
    turnOnLocalSearch: () =>
      untilClosed(async () => {
        await local.turnOn()
        changes.report()
        return readSettings()
      }),
    turnOffLocalSearch: () =>
      untilClosed(async () => {
        await local.turnOff()
        enricher.wake()
        return readSettings()
      }),
    wordsIn: (id) => untilClosed(() => local.wordsIn(id)),

    settings: async () => readSettings(),
    async updateSettings(patch: SettingsPatch) {
      const before = settings.read()
      const updated = settings.update(patch)
      if (patch.aiKey !== undefined || aiSettingNames.some((name) => updated[name] !== before[name])) {
        useNewAiSettings()
      }
      return readSettings()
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
    async findModels(server) {
      if (server) return findModels(fetcher, server.address, server.key.trim())
      const { aiAccess, aiBaseUrl } = settings.read()
      if (aiAccess === 'account' || !aiBaseUrl) return { address: aiBaseUrl, models: [], searchModels: [], suggested: '' }
      return findModels(fetcher, aiBaseUrl, settings.credential().key)
    },

    mediaFile(kind, id, page = 0) {
      const row = isItemId(id) ? library.row(id) : null
      if (!row) return null
      if (kind === 'media') {
        return row.file_ext ? { path: media.originalPath(id, row.file_ext), mime: mimeSafeToServe(row.mime) } : null
      }
      const picture = Number.isSafeInteger(page) ? library.pictureOf(row, page) : null
      if (!picture) return null
      return kind === 'thumb' ? media.thumbFile(id, picture) : { path: media.picturePath(id, picture), mime: mimeByExt[picture.ext] }
    },
    originalPicture(id, page) {
      const row = isItemId(id) ? library.row(id) : null
      const picture = row && Number.isSafeInteger(page) ? library.originalPictureOf(row, page) : null
      return picture && { path: media.picturePath(id, picture), mime: mimeByExt[picture.ext] }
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
