import type { Rect } from '@shared/capture'

export interface Draft {
  note: string
  boardId: string
}

export type ToPanel =
  | { show: 'field'; isSaved: boolean; message: string }
  | { show: 'problem'; message: string; offersOpen: boolean }
  | { show: 'thumb'; address: string }
  | { show: 'removed' }
  | { show: 'sight'; isClear: boolean }
  | { show: 'progress'; share: number }

export type FromPanel =
  | { does: 'open'; token: string }
  | { does: 'draft'; draft: Draft }
  | { does: 'undo' }
  | { does: 'stop' }
  | { does: 'open-app' }
  | { does: 'finish' }
  | { does: 'height'; height: number }

export interface PanelNews {
  token: string
  news: 'height' | 'removed' | 'closed'
  height?: number
}

export interface Thumb {
  address: string
  rect: Rect | null
  viewWidth: number
}

export const PANEL_PORT = 'panel'
