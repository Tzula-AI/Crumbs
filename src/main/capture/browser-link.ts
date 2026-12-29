import type { Part, PlayingSong, Point } from '@shared/capture'
import type { Item } from '@shared/types'
import type { FrontPage } from '../desktop-context'
import type { PartSource } from './parts'
import type { WindowParts } from './window-source'

export interface PageMedia {
  how: 'file' | 'record' | 'protected'
  save(): Promise<{ item: Item; message: string }>
}

export interface BrowserLink {
  parts: PartSource
  useWindows(windowAt: WindowParts['windowInFrontAt']): void
  pageAt(point: Point): Promise<FrontPage | null>
  song(): Promise<PlayingSong | null>
  mediaOf(part: Part): Promise<PageMedia | null>
  playingSound(): Promise<PageMedia | null>
}
