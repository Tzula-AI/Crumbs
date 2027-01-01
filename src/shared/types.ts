import type { AgentApp, AgentTarget, SentToAgent } from './agents'
import type { ItemComment, Markup, MarkupSave, MarkupSaved } from './marks'
import type { UpdatesApi } from './updates'
import type { CaptureApi } from './capture'
import type { AiProvider, SignInProvider } from './providers'

export type ItemType = 'image' | 'component' | 'video' | 'sound' | 'music' | 'colour' | 'link' | 'note' | 'file'

export type HexColor = `#${string}`

export type AiState = 'pending' | 'ready' | 'failed' | 'off'

export interface ComponentDetails {
  name: string
  html: string
  css: string
  fonts: { family: string; weight: string; sizePx: number }[]
  spacing: { label: string; value: string }[]
  svg: string
}

export interface Page {
  image: string
  thumb: string
  width: number
  height: number
}

export interface Item {
  id: string
  type: ItemType
  title: string
  note: string
  aiSummary: string
  readableText: string
  soundWords: string[]
  tags: string[]
  colorsByDominance: HexColor[]
  url: string
  source: string
  artist: string
  image: string
  thumb: string
  width: number
  height: number
  createdAt: number
  ai: AiState
  aiError: string
  boardIds: string[]
  styleIds: string[]
  media: string
  mime: string
  fileName: string
  sizeBytes: number
  durationMs: number
  waveform: number[]
  pages: Page[]
  comments: ItemComment[]
  component: ComponentDetails | null
  isPrivate: boolean
  hidesPart: boolean
  isBeingMarked: boolean
  hideNotice: HideNotice | null
  binnedAt: number | null
}

export interface TakenWords {
  id: string
  kind: 'title' | 'tags' | 'note' | ChatSubject['kind']
  words: string[]
  ownerId: string
  ownerName: string
  isReplaced: boolean
}

export interface HideNotice {
  title: string
  note: string
  tags: string[]
  link: string
  groups: ChatSubject[]
  items: { id: string; title: string }[]
  taken: TakenWords[]
  left: { words: string[]; places: number; isPending: boolean }
  isUnread: boolean
}

export interface Style {
  id: string
  name: string
  description: string
  colors: HexColor[]
  count: number
  covers: string[]
}

export interface StyleSuggestion {
  id: string
  name: string
  description: string
  colors: HexColor[]
  items: Item[]
}

export interface Board {
  id: string
  name: string
  createdAt: number
  count: number
  covers: string[]
}

export interface Placement {
  itemId: string
  x: number
  y: number
  w: number
  h: number
  z: number
}

export interface BoardDetail extends Board {
  items: Item[]
  placements: Placement[]
}

export interface Query {
  text?: string
  type?: ItemType
  types?: ItemType[]
  nearColor?: HexColor
  tag?: string
  boardId?: string
  styleId?: string
  isInBin?: boolean
  limit?: number
  offset?: number
}

export type WordPlace = 'title' | 'note' | 'comment' | 'tags' | 'description' | 'text' | 'details'

export interface Area {
  x: number
  y: number
  width: number
  height: number
}

export type MatchReason = { by: 'words'; in: WordPlace[] } | { by: 'look'; area?: Area } | { by: 'sound'; second?: number } | { by: 'topic' | 'meaning' | 'colour' | 'related' }

export interface QueryResult {
  items: Item[]
  total: number
  reasons: Record<string, MatchReason[]>
  isPending: boolean
}

export interface Chat {
  id: string
  title: string
  updatedAt: number
}

export interface ChatMessage {
  id: string
  from: 'person' | 'crumbs'
  text: string
  items: Item[]
  attachedItems: Item[]
  changes: ChatChange[]
  about: ChatSubject | null
  state: 'searching' | 'writing' | 'done' | 'stopped' | 'failed'
  error: string
  createdAt: number
}

export interface ChatChange {
  id: string
  text: string
  group: ChatSubject | null
  isUndone: boolean
}

export type ChatSubject = { kind: 'board' | 'style'; id: string; name: string }

export interface ChatDetail extends Chat {
  messages: ChatMessage[]
}

export interface ChatQuestion {
  chatId?: string
  text: string
  itemIds?: string[]
  about?: { kind: 'board' | 'style'; id: string }
}

export interface Answer {
  text: string
  items: Item[]
}

export type SaveInput = {
  note?: string
  boardId?: string
  isPrivate?: boolean
  title?: string
  pageUrl?: string
  pageTitle?: string
  source?: string
  createdAt?: number
} & (
  | { kind: 'image'; bytes: Uint8Array }
  | { kind: 'component'; bytes: Uint8Array; component: ComponentDetails }
  | { kind: 'video'; bytes: Uint8Array; mime: string; poster: Uint8Array; durationMs: number; width: number; height: number }
  | { kind: 'sound'; bytes: Uint8Array; mime: string; durationMs: number; waveform: number[] }
  | { kind: 'colour'; colors: HexColor[] }
  | { kind: 'file'; bytes: Uint8Array; name: string; mime: string }
  | { kind: 'url'; url: string }
  | { kind: 'text'; text: string }
  | { kind: 'music'; title: string; artist: string; url?: string; artworkUrl?: string }
)

export interface TagChange {
  add?: string[]
  remove?: string[]
}

export type ItemPatch = Partial<Pick<Item, 'title' | 'note' | 'tags' | 'isPrivate'>> & { tagChange?: TagChange }

export interface Settings {
  aiEnabled: boolean
  aiProvider: AiProvider | 'not-chosen'
  hasPrivateAi: boolean
  aiAccess: 'account' | 'key'
  aiAccountName: string
  aiBaseUrl: string
  aiModel: string
  embedModel: string
  hasKey: boolean
  shortcutCapture: string
  shortcutSearch: string
  shortcutCopied: string
  showButton: boolean
  playsSound: boolean
  openAtLogin: boolean
  agentAccess: 'off' | 'read' | 'read-and-save' | 'organise'
  agentCapture: boolean
  sendsToAntigravity: boolean
  hasFinishedSetup: boolean
  localSearch: 'off' | 'downloading' | 'on'
  theme: 'system' | 'light' | 'dark'
  addsScreenshots: boolean
  trashesScreenshots: boolean
}

export type SettingsPatch = Partial<Omit<Settings, 'hasKey' | 'hasPrivateAi' | 'aiAccountName' | 'localSearch'>> & { aiKey?: string }

export interface LocalSearchStatus {
  state: Settings['localSearch']
  downloadBytes: number
  receivedBytes: number
  itemsLeft: number
  itemsFailed: number
  waitsForPower: boolean
  error: string
}

export interface ScreenshotStatus {
  folder: string
  state: 'off' | 'looking' | 'ready' | 'refused'
  waiting: number
  waitingBytes: number
  isBringingIn: boolean
  done: number
  total: number
  failed: number
}

export type HostKind = 'chromium' | 'firefox'
export type ExtensionKind = HostKind | 'safari'

export interface BrowserFound {
  name: string
  kind: ExtensionKind
  address: string
  isLasting: boolean
  isClosedOff: boolean
}

export interface ExtensionStatus {
  isOn: boolean
  isSupported: boolean
  paths: Record<ExtensionKind, string>
  browsersFound: BrowserFound[]
  connected: { browser: string; canReadPages: boolean }[]
}

export interface AgentActivity {
  id: string
  agent: string
  text: string
  at: number
  isUndone: boolean
}

export interface AgentConnection {
  claudeCommand: string
  codexCommand: string
  antigravityCommand: string
  config: string
  http: { isOn: boolean; address: string; hasToken: boolean; problem: string }
}

export type ShortcutName = 'shortcutCapture' | 'shortcutSearch' | 'shortcutCopied'

export type PermissionState = 'granted' | 'denied' | 'unknown' | 'not-needed'

export interface ModelsFound {
  address: string
  models: string[]
  searchModels: string[]
  suggested: string
}

export interface CrumbsApi extends UpdatesApi {
  platform: 'darwin' | 'linux' | 'win32'

  query(q: Query): Promise<QueryResult>
  get(id: string): Promise<Item | null>
  similar(id: string, limit?: number): Promise<Item[]>
  ask(question: string): Promise<Answer>
  chats(): Promise<Chat[]>
  chat(id: string): Promise<ChatDetail | null>
  sendToChat(question: ChatQuestion): Promise<ChatDetail>
  retryChat(chatId: string): Promise<ChatDetail>
  stopChat(chatId: string): Promise<void>
  undoChatChange(chatId: string, changeId: string): Promise<ChatDetail>
  renameChat(id: string, title: string): Promise<void>
  deleteChat(id: string): Promise<void>
  mostUsedTags(limit?: number): Promise<{ tag: string; count: number }[]>

  save(input: SaveInput): Promise<Item>
  saveFiles(files: File[], opts?: { boardId?: string; note?: string }): Promise<Item[]>
  saveCopied(boardId?: string): Promise<Item[]>
  copiedLink(): Promise<string>
  isCopySecret(): Promise<boolean>
  update(id: string, patch: ItemPatch): Promise<Item>
  moveToBin(ids: string[]): Promise<void>
  restoreFromBin(ids: string[]): Promise<void>
  deleteForever(ids: string[]): Promise<void>
  emptyBin(): Promise<void>
  agentActivity(): Promise<AgentActivity[]>
  undoAgentChange(id: string): Promise<void>
  addPages(id: string, pictures: Uint8Array[]): Promise<Item>
  retryAi(id: string): Promise<void>
  markup(id: string, page: number): Promise<Markup>
  originalPicture(id: string, page: number): Promise<{ bytes: Uint8Array; mime: string }>
  saveMarkup(id: string, page: number, save: MarkupSave): Promise<MarkupSaved | null>
  replaceCopied(id: string, page: number): Promise<boolean>
  startMarking(id: string): Promise<void>
  finishMarking(id: string): Promise<void>
  closeHideNotice(id: string): Promise<void>
  takenOff(ownerId: string): Promise<TakenWords[]>
  putBackTaken(takenId: string): Promise<string>
  deleteTaken(takenId: string): Promise<void>
  copyWithComments(id: string, page: number, png: Uint8Array): Promise<void>
  setMarksUnsaved(isUnsaved: boolean): void

  styles(): Promise<Style[]>
  style(id: string): Promise<Style | null>
  createStyle(name: string, itemIds: string[]): Promise<Style>
  updateStyle(id: string, patch: { name?: string; description?: string }): Promise<Style>
  deleteStyleKeepingItems(id: string): Promise<void>
  addToStyle(styleId: string, itemIds: string[]): Promise<void>
  removeFromStyle(styleId: string, itemIds: string[]): Promise<void>
  styleSuggestion(): Promise<StyleSuggestion | null>
  acceptStyle(suggestionId: string, choice: { name: string; description: string; itemIds: string[] }): Promise<Style>
  declineStyle(suggestionId: string, how: 'later' | 'never'): Promise<void>
  reopenStyle(suggestionId: string): Promise<void>

  storage(): Promise<{ bytes: number; items: number; dir: string }>

  boards(): Promise<Board[]>
  board(id: string): Promise<BoardDetail | null>
  createBoard(name: string, itemIds?: string[]): Promise<Board>
  renameBoard(id: string, name: string): Promise<void>
  deleteBoardKeepingItems(id: string): Promise<void>
  addToBoard(boardId: string, itemIds: string[]): Promise<void>
  removeFromBoard(boardId: string, itemIds: string[]): Promise<void>
  setPlacements(boardId: string, placements: Placement[]): Promise<void>
  exportBoard(name: string, png: Uint8Array): Promise<'saved' | 'cancelled'>

  settings(): Promise<Settings>
  updateSettings(patch: SettingsPatch): Promise<Settings>
  signInToAi(provider: SignInProvider): Promise<Settings>
  cancelAiSignIn(): Promise<void>
  signOutOfAi(provider: SignInProvider): Promise<Settings>
  checkAiConnection(): Promise<{ ok: boolean; error?: string }>
  findModels(server?: { address: string; key: string }): Promise<ModelsFound>
  localSearchStatus(): Promise<LocalSearchStatus>
  turnOnLocalSearch(): Promise<Settings>
  turnOffLocalSearch(): Promise<Settings>
  screenPermission(): Promise<PermissionState>
  openScreenPermissionSettings(): Promise<void>

  screenshotStatus(): Promise<ScreenshotStatus>
  lookForScreenshots(): Promise<void>
  bringInScreenshots(): Promise<void>
  stopBringingInScreenshots(): Promise<void>
  openFolderPermissionSettings(): Promise<void>

  extensionStatus(): Promise<ExtensionStatus>
  setExtensionOn(isOn: boolean): Promise<ExtensionStatus>
  showExtensionFolder(kind: ExtensionKind): Promise<void>
  onExtensionChange(cb: (status: ExtensionStatus) => void): () => void

  agentConnection(): Promise<AgentConnection>
  setAgentHttpOn(isOn: boolean): Promise<AgentConnection>
  makeAgentToken(): Promise<string>
  revokeAgentToken(): Promise<AgentConnection>

  openUrl(url: string): Promise<void>
  copyItem(id: string, page?: number): Promise<void>
  openFile(id: string, page?: number): Promise<'opened' | 'shown-in-folder'>
  showInFolder(id: string, page?: number): Promise<void>
  startDrag(id: string, page?: number): void
  agentApps(): Promise<AgentApp[]>
  isAgentInstalled(app: AgentApp): Promise<boolean>
  sendToAgent(target: AgentTarget, itemIds: string[]): Promise<SentToAgent>

  shortcutProblems(): Promise<ShortcutName[]>
  onShortcutProblemsChange(cb: (problems: ShortcutName[]) => void): () => void
  setRecordingShortcut(isRecording: boolean): Promise<void>

  onLibraryChange(cb: () => void): () => void
  onChatMessage(cb: (change: { chatId: string; message: ChatMessage }) => void): () => void
  onLeaving(cb: () => Promise<boolean>): () => void
  onNavigateRequest(cb: (to: { view: 'search' | 'settings' } | { view: 'item'; id: string; marksUp?: boolean }) => void): () => void

  capture: CaptureApi
}

declare global {
  interface Window {
    crumbs: CrumbsApi
  }
}
