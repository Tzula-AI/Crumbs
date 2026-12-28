import type { ChatMessage, CrumbsApi, Item, SaveInput, Style } from '@shared/types'

type DataMethods =
  | 'query' | 'get' | 'similar' | 'ask' | 'chats' | 'chat' | 'sendToChat' | 'retryChat' | 'stopChat' | 'renameChat' | 'deleteChat' | 'mostUsedTags'
  | 'save' | 'update' | 'moveToBin' | 'restoreFromBin' | 'retryAi'
  | 'deleteForever' | 'emptyBin' | 'addPages' | 'styles' | 'style' | 'createStyle' | 'updateStyle' | 'deleteStyleKeepingItems'
  | 'addToStyle' | 'removeFromStyle' | 'styleSuggestion' | 'acceptStyle' | 'declineStyle' | 'reopenStyle' | 'storage'
  | 'boards' | 'board' | 'createBoard' | 'renameBoard' | 'deleteBoardKeepingItems'
  | 'addToBoard' | 'removeFromBoard' | 'setPlacements'
  | 'settings' | 'updateSettings' | 'checkAiConnection' | 'findModels'
  | 'signInToAi' | 'cancelAiSignIn' | 'signOutOfAi' | 'localSearchStatus' | 'turnOnLocalSearch' | 'turnOffLocalSearch'

export interface Engine extends Pick<CrumbsApi, DataMethods> {
  mediaFile(kind: 'item' | 'thumb' | 'media', id: string, page?: number): { path: string; mime: string } | null
  wordsIn(id: string): Promise<string>
  saveHeld(input: SaveInput): Promise<Item>
  holdAi(id: string): void
  releaseAi(id: string): void
  stylesForAgents(): Promise<Style[]>
  close(): Promise<void>
}

export interface LocalReader {
  readonly space: string
  readonly downloadBytes: number
  isInstalled(): Promise<boolean>
  install(received: (bytes: number) => void, stopped: AbortSignal): Promise<void>
  uninstall(): Promise<void>
  readPicture(bytes: Uint8Array): Promise<{ vector: Float32Array; text: string }>
  embedText(words: string): Promise<Float32Array>
  close(): void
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
  secrets: { encrypt(plain: string): Uint8Array; decrypt(sealed: Uint8Array): string }
  onLibraryChange(): void
  onChatMessage(change: { chatId: string; message: ChatMessage }): void
  openInBrowser(url: string): void
  privateAi?: PrivateAi
  localReader?: LocalReader
  fetch?: typeof fetch
}

export type CreateEngine = (options: EngineOptions) => Promise<Engine>
