import type { CrumbsApi } from '@shared/types'

type DataMethods =
  | 'query' | 'get' | 'similar' | 'ask' | 'mostUsedTags'
  | 'save' | 'update' | 'moveToBin' | 'restoreFromBin' | 'retryAi'
  | 'boards' | 'board' | 'createBoard' | 'renameBoard' | 'deleteBoardKeepingItems'
  | 'addToBoard' | 'removeFromBoard' | 'setPlacements'
  | 'settings' | 'updateSettings' | 'checkAiConnection'
  | 'signInToAi' | 'cancelAiSignIn' | 'signOutOfAi'

export interface Engine extends Pick<CrumbsApi, DataMethods> {
  mediaFile(kind: 'item' | 'thumb', id: string): { path: string; mime: string } | null
  close(): Promise<void>
}

export interface DecodedImage {
  width: number
  height: number
  thumbJpeg: Uint8Array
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
  openInBrowser(url: string): void
  privateAi?: PrivateAi
  fetch?: typeof fetch
}

export type CreateEngine = (options: EngineOptions) => Promise<Engine>
