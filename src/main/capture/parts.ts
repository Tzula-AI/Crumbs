import type { Part, PickMode, Point } from '@shared/capture'
import type { SaveInput } from '@shared/types'
import { encloses } from '../geometry'

export type { Part, Point }

export interface PartSource {
  begin(): Promise<void>
  partsAt(screenPoint: Point): Promise<Part[] | null>
  saveInputFor(part: Part, pictureBytes: Uint8Array, mode?: PickMode): Promise<Partial<SaveInput> | null>
  saveDeadlineMs?(part: Part): number
  end(): void
  scrollingPageAt?(screenPoint: Point): Promise<Part | null>
}

const READY_DEADLINE_MS = 3000
const ANSWER_DEADLINE_MS = 700
const SAVE_DEADLINE_MS = 5000
const EDGE_SLACK = 4

export class Parts {
  private begun = new Map<PartSource, Promise<boolean>>()
  private givenBy = new Map<string, PartSource>()
  private savesInProgress = 0
  private endsAfterSaves = false

  constructor(private readonly sourcesInOrder: readonly PartSource[]) {}

  begin(onSourceReady = () => {}): void {
    this.endNow()
    for (const source of this.sourcesInOrder) {
      const beginning = source.begin().then(() => true, () => false)
      this.begun.set(source, beginning)
      void beginning.then((isReady) => isReady && this.begun.get(source) === beginning && onSourceReady())
    }
  }

  end(): void {
    if (this.savesInProgress) this.endsAfterSaves = true
    else this.endNow()
  }

  private endNow(): void {
    this.endsAfterSaves = false
    for (const source of this.begun.keys()) source.end()
    this.begun.clear()
    this.givenBy.clear()
  }

  async smallestToLargestAt(point: Point): Promise<Part[]> {
    let chain: Part[] = []
    for (const source of this.begun.keys()) {
      const found = await this.ask(source, () => source.partsAt(point))
      if (!found?.length) continue
      for (const part of found) this.givenBy.set(part.id, source)
      chain = chain.length ? insideWindow(chain, found) : found
    }
    return chain
  }

  async scrollingPageAt(point: Point): Promise<Part | null> {
    for (const source of this.begun.keys()) {
      const page = source.scrollingPageAt && await this.ask(source, () => source.scrollingPageAt!(point))
      if (!page) continue
      this.givenBy.set(page.id, source)
      return page
    }
    return null
  }

  async saveInputFor(part: Part, pictureBytes: Uint8Array, mode?: PickMode): Promise<Partial<SaveInput> | null> {
    const source = this.givenBy.get(part.id)
    if (!source) return null
    this.savesInProgress++
    try {
      return await withDeadline(source.saveInputFor(part, pictureBytes, mode).catch(() => null), source.saveDeadlineMs?.(part) ?? SAVE_DEADLINE_MS)
    } finally {
      this.savesInProgress--
      if (this.endsAfterSaves && !this.savesInProgress) this.endNow()
    }
  }

  private async ask<T>(source: PartSource, question: () => Promise<T>): Promise<T | null> {
    const isReady = await withDeadline(this.begun.get(source) ?? Promise.resolve(false), READY_DEADLINE_MS)
    return isReady ? withDeadline(question().catch(() => null), ANSWER_DEADLINE_MS) : null
  }
}

function insideWindow(chain: Part[], found: Part[]): Part[] {
  const window = found.find((part) => part.kind === 'window')
  if (!window || chain.some((part) => part.kind === 'window')) return chain
  return [...chain.filter((part) => encloses(window.bounds, part.bounds, EDGE_SLACK) && !encloses(part.bounds, window.bounds, EDGE_SLACK)), window]
}

function withDeadline<T>(answer: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout
  const late = new Promise<null>((done) => (timer = setTimeout(done, ms, null)))
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}
