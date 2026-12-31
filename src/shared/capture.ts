import type { HexColor, SaveInput } from './types'

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export interface Rect extends Point, Size {}

export type PartKind = 'window' | 'page' | 'section' | 'card' | 'picture' | 'video' | 'sound' | 'button' | 'text' | 'icon' | 'colour' | 'file'

export interface Part {
  id: string
  name: string
  kind: PartKind
  bounds: Rect
}

export type PickMode = 'part' | 'window' | 'scrolling' | 'video' | 'colour' | 'text'

export interface PlayingSong {
  title: string
  artist: string
  url: string
  artworkUrl: string
}

export interface OverlayOpening {
  mode: PickMode
  size: Size
  pointer: Point
  barCenter: Point
  buttonCenter: Point | null
  showsLetters: boolean
  lastArea: Rect | null
  pageThumbs: string[]
}

export interface OverlayExtras {
  song: PlayingSong | null
  offersScrollingPage: boolean
}

export interface Flight {
  thumb: string
  from: Rect
  to: Point
}

export interface RawPicture extends Size {
  bgra: Uint8Array
}

export type OverlayChoice =
  | { what: 'part'; part: Part; mode: PickMode }
  | { what: 'area'; area: Rect; mode: PickMode }
  | { what: 'screen' }
  | { what: 'song' }
  | { what: 'colours'; colors: HexColor[] }

export type SavedLook =
  | { look: 'picture'; thumb: string }
  | { look: 'video' }
  | { look: 'sound' }
  | { look: 'colours'; colors: HexColor[] }
  | { look: 'words'; words: string }

export type DockView =
  | { view: 'note'; saved: SavedLook; message: string; canMark: boolean }
  | { view: 'saved' }
  | { view: 'removed' }
  | { view: 'pages'; thumbs: string[] }
  | { view: 'recording'; isSoundOnly: boolean; isInsideRegion: boolean }
  | { view: 'problem'; problem: 'permission' }
  | { view: 'problem'; problem: 'shortcut'; accelerator: string }
  | { view: 'problem'; problem: 'failed'; message: string }

export type ReadWords = { state: 'off' | 'downloading' | 'reading' | 'none' | 'failed' } | { state: 'read'; words: string }

export interface RecordingPlan {
  isSoundOnly: boolean
  screen: Size
  region: Rect
  limitMs: number
  hidesPointer: boolean
}

export type Recorded = Extract<SaveInput, { kind: 'video' | 'sound' }>

export interface NoteDraft {
  note: string
  boardId: string
  isPrivate: boolean
}

type Listen<T> = (cb: (value: T) => void) => () => void

export interface OverlayApi {
  onOpen: Listen<OverlayOpening>
  onExtras: Listen<OverlayExtras>
  onPartsReady: Listen<boolean>
  onFreeze: Listen<void>
  onRemoved: Listen<void>
  onFlight: Listen<Flight>
  onTaken(cb: () => void): () => void
  onRecording: Listen<Rect>
  onClear: Listen<void>
  partsAt(point: Point, mode: PickMode): Promise<Part[]>
  outlined(area: Rect): void
  picture(): Promise<RawPicture>
  setFrozen(isFrozen: boolean, isAskedFor: boolean): void
  save(choice: OverlayChoice, addsPage: boolean): void
  saveDropped(inputs: SaveInput[]): void
  saveFiles(files: File[]): Promise<void>
  record(region: Rect | null): void
  repeatLastArea(): void
  undoLastSave(): void
  setLettersShown(isShown: boolean): void
  finishPages(): void
  close(): void
}

export interface DockApi {
  onView: Listen<DockView>
  onWords: Listen<ReadWords>
  onCopied(cb: () => void): () => void
  onCanMark: Listen<boolean>
  onOfferExtension(cb: () => void): () => void
  onRecord: Listen<RecordingPlan>
  onStopRecording: Listen<void>
  setSolidAreas(areas: Rect[]): void
  setPointerOverSolid(isOver: boolean): void
  recordingStarted(): void
  recorded(result: Recorded): void
  recordingFailed(message: string): void
  cancelRecording(): void
  hideRecorder(): void
  changeDraft(draft: NoteDraft): void
  closeNote(): void
  undoSave(): void
  openSavedItem(): void
  markUp(): void
  openSettings(): void
  finishPages(): void
  dismiss(): void
}

export interface ButtonApi {
  save(inputs: SaveInput[]): Promise<void>
  dragEntered(): void
  moveBy(dx: number, dy: number): void
  finishMoving(): void
  openMenu(): void
}

export interface GlassArea extends Rect {
  radius: number
}

export interface CaptureApi {
  open(): void
  setGlass(areas: GlassArea[]): void
  showProblem(message: string): void
  overlay: OverlayApi
  dock: DockApi
  button: ButtonApi
}
