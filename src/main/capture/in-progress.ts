import type { NoteDraft } from '@shared/capture'
import type { Item } from '@shared/types'
import type { FrontPage } from '../desktop-context'

export interface Note {
  saves: Promise<Item>[]
  draft: NoteDraft
  markingPrivate: Promise<void>
  holding: NodeJS.Timeout
}

export interface PageSave {
  first: Promise<Item>
  saving: Promise<Item>
  thumbs: string[]
}

export interface ForPage {
  started(): void
  saved(item: Item): void
  failed(error: Error): void
}

export interface Recording {
  page: Promise<FrontPage>
  finish(): void
  forPage?: ForPage
}
