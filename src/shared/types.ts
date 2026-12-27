import type { AiProvider, SignInProvider } from './providers'

export type ItemType = 'image' | 'link' | 'music' | 'note'

export type HexColor = `#${string}`

export type AiState = 'pending' | 'ready' | 'failed' | 'off'

export interface Item {
  id: string
  type: ItemType
  title: string
  note: string
  aiSummary: string
  readableText: string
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
  nearColor?: HexColor
  tag?: string
  boardId?: string
  limit?: number
  offset?: number
}

export interface QueryResult {
  items: Item[]
  total: number
}

export interface Answer {
  text: string
  items: Item[]
}

export type SaveInput = {
  note?: string
  boardId?: string
  pageUrl?: string
  pageTitle?: string
  source?: string
} & (
  | { kind: 'image'; bytes: Uint8Array }
  | { kind: 'url'; url: string }
  | { kind: 'text'; text: string }
  | { kind: 'music'; title: string; artist: string; url?: string; artworkUrl?: string }
)

export type ItemPatch = Partial<Pick<Item, 'title' | 'note' | 'tags'>>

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
  shortcutArea: string
  shortcutSearch: string
  showButton: boolean
  openAtLogin: boolean
  theme: 'system' | 'light' | 'dark'
}

export type SettingsPatch = Partial<Omit<Settings, 'hasKey' | 'hasPrivateAi' | 'aiAccountName'>> & { aiKey?: string }

export type PermissionState = 'granted' | 'denied' | 'unknown' | 'not-needed'

export interface CrumbsApi {
  platform: 'darwin' | 'linux' | 'win32'

  query(q: Query): Promise<QueryResult>
  get(id: string): Promise<Item | null>
  similar(id: string, limit?: number): Promise<Item[]>
  ask(question: string): Promise<Answer>
  mostUsedTags(limit?: number): Promise<{ tag: string; count: number }[]>

  save(input: SaveInput): Promise<Item>
  saveFiles(files: File[], opts?: { boardId?: string; note?: string }): Promise<Item[]>
  update(id: string, patch: ItemPatch): Promise<Item>
  moveToBin(ids: string[]): Promise<void>
  restoreFromBin(ids: string[]): Promise<void>
  retryAi(id: string): Promise<void>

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
  screenPermission(): Promise<PermissionState>
  openScreenPermissionSettings(): Promise<void>

  openUrl(url: string): Promise<void>
  copyImage(id: string): Promise<void>
  startDrag(id: string): void

  onLibraryChange(cb: () => void): () => void
  onNavigateRequest(cb: (to: { view: 'search' | 'settings' } | { view: 'item'; id: string }) => void): () => void

  capture: CaptureApi
}

export interface Shot {
  previewDataUrl: string
  error: 'permission' | 'failed' | null
}

export interface PlayingSong {
  title: string
  artist: string
  url: string
  artworkUrl: string
}

export interface CaptureOpening {
  shot: Shot
  isNewSession: boolean
  buttonCenter: { x: number; y: number }
}

export interface CaptureApi {
  open(): void
  close(): void
  retakeAsArea(): void
  playingSong(): Promise<PlayingSong | null>
  submit(input: { note: string; use: 'shot' | 'song' | 'note' }): Promise<Item>
  dropOnButton(input: SaveInput): Promise<Item>
  moveButtonBy(dx: number, dy: number): void
  finishMovingButton(): void
  openLibrary(): void
  openMenu(): void
  onOpen(cb: (opening: CaptureOpening) => void): () => void
  onSaved(cb: () => void): () => void
}

declare global {
  interface Window {
    crumbs: CrumbsApi
  }
}
