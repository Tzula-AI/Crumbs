import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import type { Point, Rect } from '@shared/capture'

interface AreaOnDisplay {
  displayId: number
  area: Rect
}

export interface Remembered {
  openings: number
  lettersChoice: 'shown' | 'hidden' | 'not-chosen'
  lastArea: AreaOnDisplay | null
  buttonCenter: Point | null
  toldTaken: string
  extensionOffers: number
}

const LETTERS_SHOWN_FOR = 5
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function validPoint(value: Partial<Point> | null | undefined): Point | null {
  return value && isNumber(value.x) && isNumber(value.y) ? { x: value.x, y: value.y } : null
}

function validArea(value: Partial<AreaOnDisplay> | null | undefined): AreaOnDisplay | null {
  const corner = validPoint(value?.area)
  if (!corner || !value?.area || !isNumber(value.displayId)) return null
  const { width, height } = value.area
  return width > 0 && height > 0 ? { displayId: value.displayId, area: { ...corner, width, height } } : null
}

function read(file: string): Partial<Remembered> {
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as Partial<Remembered> | null) ?? {}
  } catch {
    return {}
  }
}

export class CaptureMemory {
  private kept: Remembered
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {
    const { openings, lettersChoice, lastArea, buttonCenter, toldTaken, extensionOffers } = read(file)
    this.kept = {
      openings: isNumber(openings) ? openings : 0,
      lettersChoice: lettersChoice === 'shown' || lettersChoice === 'hidden' ? lettersChoice : 'not-chosen',
      lastArea: validArea(lastArea),
      buttonCenter: validPoint(buttonCenter),
      toldTaken: typeof toldTaken === 'string' ? toldTaken : '',
      extensionOffers: isNumber(extensionOffers) ? extensionOffers : 0
    }
  }

  get current(): Readonly<Remembered> {
    return this.kept
  }

  get showsLetters(): boolean {
    const { lettersChoice, openings } = this.kept
    return lettersChoice === 'shown' || (lettersChoice === 'not-chosen' && openings < LETTERS_SHOWN_FOR)
  }

  change(patch: Partial<Remembered>): void {
    this.kept = { ...this.kept, ...patch }
    const text = JSON.stringify(this.kept)
    this.writing = this.writing.then(() => writeFile(this.file, text)).catch(() => {})
  }

  settled(): Promise<void> {
    return this.writing
  }
}
