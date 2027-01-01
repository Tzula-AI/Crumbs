import type { dataMethods } from '@shared/ipc'
import type { Markup, MarkupSave, MarkupSaved } from '@shared/marks'
import type { Area, ChatMessage, CrumbsApi, Item, Query, QueryResult, SaveInput, Style, TakenWords } from '@shared/types'

export type AgentChange =
  | { do: 'edit'; ids: string[]; title?: string; note?: string; addTags: string[]; removeTags: string[] }
  | { do: 'add'; kind: 'board' | 'style'; name: string; ids: string[]; mayCreate: boolean }
  | { do: 'remove'; kind: 'board' | 'style'; name: string; ids: string[] }
  | { do: 'rename'; kind: 'board' | 'style'; name: string; newName: string }
  | { do: 'bin'; ids: string[] }

export interface AgentChangeDone {
  changeId: string
  text: string
  count: number
}

export interface Engine extends Pick<CrumbsApi, (typeof dataMethods)[number]> {
  mediaFile(kind: 'item' | 'thumb' | 'media', id: string, page?: number): { path: string; mime: string } | null
  originalPicture(id: string, page: number): { path: string; mime: string } | null
  markup(id: string, page: number): Promise<Markup>
  saveMarkup(id: string, page: number, save: MarkupSave): Promise<MarkupSaved | null>
  startMarking(id: string): void
  finishMarking(id: string): void
  closeHideNotice(id: string): void
  takenOff(ownerId: string): TakenWords[]
  putBackTaken(takenId: string): string
  deleteTaken(takenId: string): void
  timesMarked(): number
  findShared(query: Query): Promise<QueryResult>
  wordsIn(id: string): Promise<string>
  saveHeld(input: SaveInput): Promise<Item>
  findSame(bytes: Uint8Array): Promise<{ id: string; isBinned: boolean } | null>
  binnedSizes(): Promise<Set<number>>
  moveToTop(id: string, at: number): Promise<void>
  putOnDisk(): Promise<boolean>
  holdAi(id: string): void
  releaseAi(id: string): void
  stylesForAgents(): Promise<Style[]>
  getShared(id: string): Promise<Item | null>
  changeForAgent(agent: string, change: AgentChange): Promise<AgentChangeDone | null>
  saveForAgent(agent: string, input: SaveInput): Promise<{ item: Item; changeId: string }>
  undoForAgent(changeId: string): Promise<string>
  close(): Promise<void>
}

export interface PicturePart {
  area: Area
  vector: Float32Array
}

export type InstalledModels = 'none' | 'pictures' | 'text' | 'all'

export interface SoundWindow {
  from: number
  seconds: number
  total: number
}

export interface HeardSound {
  moments: { second: number; vector: Float32Array }[]
  word: string
  speech: string
}

export interface LocalReader {
  readonly versions: { look: string; words: string; parts: string; text: string; sound: string }
  readonly downloadBytes: number
  installed(): Promise<InstalledModels>
  install(received: (bytes: number) => void, stopped: AbortSignal): Promise<void>
  uninstall(): Promise<void>
  lookAt(bytes: Uint8Array): Promise<Float32Array>
  lookAtParts(bytes: Uint8Array): Promise<PicturePart[]>
  readWords(bytes: Uint8Array): Promise<string>
  embedText(words: string): Promise<Float32Array>
  embedPassages(passages: readonly string[]): Promise<Float32Array[]>
  embedSearch(words: string): Promise<Float32Array>
  durationOf(path: string): Promise<number>
  hear(path: string, window: SoundWindow): Promise<HeardSound>
  embedSound(words: string): Promise<Float32Array | null>
  close(): void
}

export interface PowerSource {
  isOnBattery(): boolean
  whenChanged(notify: () => void): void
}

export interface DecodedImage {
  width: number
  height: number
  thumb: Uint8Array
  sampleRgba: Uint8Array
}

export interface PrivateAi {
  baseUrl: string
  model: string
  embedModel: string
  key: string
}

export interface EngineOptions {
  dir: string
  decodeImage(bytes: Uint8Array): Promise<DecodedImage>
  isBlackIn(bytes: Uint8Array, areas: readonly Area[], except: readonly Area[]): Promise<boolean>
  secrets: { encrypt(plain: string): Uint8Array; decrypt(sealed: Uint8Array): string }
  onLibraryChange(): void
  onChatMessage(change: { chatId: string; message: ChatMessage }): void
  openInBrowser(url: string): void
  privateAi?: PrivateAi
  localReader?: LocalReader
  power?: PowerSource
  fetch?: typeof fetch
}

export type CreateEngine = (options: EngineOptions) => Promise<Engine>
