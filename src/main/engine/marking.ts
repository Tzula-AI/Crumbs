import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Point, Size } from '@shared/capture'
import { hiddenAreas, hidesTheSame, markupProblem, readMarks, type Mark, type Markup, type MarkupSave, type MarkupSaved } from '@shared/marks'
import type { Area, HexColor } from '@shared/types'
import type { EngineOptions } from './contract'
import type { ItemRow, Library } from './library'
import { finishedPicture } from './markups'
import { isMoving, readPicture, type MediaStore, type Picture, type StoredPicture } from './media'

interface MarkingParts {
  library: Library
  media: MediaStore
  decodeImage: EngineOptions['decodeImage']
  isBlackIn: EngineOptions['isBlackIn']
  forget(row: ItemRow, picture: string, palette: HexColor[] | null): void
}

const arrowSteps = 32
const notSaved = 'These marks could not be saved.'

function sayPlainly(error: unknown): never {
  if (!(error instanceof Error && 'code' in error)) throw error
  throw new Error(error.code === 'ENOSPC' ? 'There is not enough space on this computer.' : 'Crumbs cannot write to its library folder.', { cause: error })
}

export class Marking {
  private readonly saves = new Map<string, Promise<unknown>>()

  constructor(private readonly parts: MarkingParts) {}

  async read(id: string, page: number): Promise<Markup> {
    const { library, media } = this.parts
    const { picture, size } = this.originalOf(id, page)
    const bytes = await readFile(media.picturePath(id, picture)).catch(() => {
      throw new Error('The saved picture could not be opened.')
    })
    const { seq, type } = library.keptRow(id)
    const saved = library.markups.get(seq, picture.key)
    return {
      problem: markupProblem({ type, isMoving: isMoving(bytes), ...size }),
      revision: saved?.revision ?? 0,
      marks: saved ? (JSON.parse(saved.marks) as Mark[]) : []
    }
  }

  save(id: string, page: number, given: MarkupSave): Promise<MarkupSaved | null> {
    const saving = (this.saves.get(id) ?? Promise.resolve()).then(() => this.write(id, page, given)).catch(sayPlainly)
    const settled = saving.then(() => undefined, () => undefined).then(() => {
      if (this.saves.get(id) === settled) this.saves.delete(id)
    })
    this.saves.set(id, settled)
    return saving
  }

  private async write(id: string, page: number, given: MarkupSave): Promise<MarkupSaved | null> {
    const { library, media, decodeImage } = this.parts
    if (!library.row(id)) return null
    const { problem, marks: marksBefore } = await this.read(id, page)
    if (problem) throw new Error(problem)
    const { picture: original, size } = this.originalOf(id, page)
    const marks = readMarks(given.marks, size)
    if (marks.length > 0 !== !!given.picture) throw new Error(notSaved)
    const finished = given.picture && (await this.readFinished(given.picture, marks, size))
    const hasChangedHidden = !hidesTheSame(marksBefore, marks)
    const shown = hasChangedHidden && page === 0 ? (finished ?? (await readPicture(await readFile(media.picturePath(id, original)), decodeImage))) : null
    const stored = finished && { key: randomUUID(), ext: finished.ext, thumbExt: finished.thumbExt }
    if (stored) await media.writePicture(id, stored.key, finished)
    let old: StoredPicture | null
    try {
      if (!library.row(id)) return await this.dropped(id, stored)
      const before = library.setMarkup(id, {
        picture: original.key, revision: given.revision + 1, marks: JSON.stringify(marks),
        shown_key: stored?.key ?? '', shown_ext: stored?.ext ?? '', shown_thumb_ext: stored?.thumbExt ?? ''
      }, hasChangedHidden ? (row) => this.parts.forget(row, original.key, shown && shown.palette) : undefined)
      old = before && finishedPicture(before)
    } catch (error) {
      await this.dropped(id, stored)
      throw error
    }
    if (old) await media.remove({ id, pictures: [old], originalExt: '' }).catch(() => undefined)
    return { revision: given.revision + 1, hasChangedHidden }
  }

  private async dropped(id: string, stored: StoredPicture | null): Promise<null> {
    if (stored) await this.parts.media.remove({ id, pictures: [stored], originalExt: '' })
    return null
  }

  private async readFinished(bytes: Uint8Array, marks: readonly Mark[], size: Size): Promise<Picture> {
    const { decodeImage, isBlackIn } = this.parts
    const picture = await readPicture(bytes, decodeImage)
    if (picture.width !== size.width || picture.height !== size.height) throw new Error(notSaved)
    const areas = hiddenAreas(marks)
    if (areas.length && !(await isBlackIn(bytes, areas, marks.flatMap(reachOf)))) throw new Error('The hidden part could not be covered, so nothing was saved. Try again.')
    return picture
  }

  private originalOf(id: string, page: number): { picture: StoredPicture; size: Size } {
    const { library } = this.parts
    const row = library.keptRow(id)
    const picture = Number.isSafeInteger(page) ? library.originalPictureOf(row, page) : null
    if (!picture) throw new Error('This has no picture.')
    return { picture, size: page === 0 ? { width: row.width, height: row.height } : library.pageSize(row.seq, page) }
  }
}

function reachOf(mark: Mark): Area[] {
  const along = (points: readonly Point[], by: number) => points.map(({ x, y }, index) => {
    const next = points[index + 1] ?? { x, y }
    const [left, top] = [Math.min(x, next.x) - by, Math.min(y, next.y) - by]
    return { x: left, y: top, width: Math.max(x, next.x) + by - left, height: Math.max(y, next.y) + by - top }
  })
  switch (mark.kind) {
    case 'hide': return []
    case 'arrow': {
      const { from, to, head, line } = mark
      const steps = Array.from({ length: arrowSteps + 1 }, (_, step) => step / arrowSteps)
      return [...along(steps.map((step) => ({ x: from.x + (to.x - from.x) * step, y: from.y + (to.y - from.y) * step })), line), ...along([to], head + line)]
    }
    case 'pen': return along(mark.points, mark.line * 2)
    case 'box': {
      const { x, y, width, height } = mark.area
      return along([{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }, { x, y }], mark.line * 2)
    }
    case 'highlight': return along([mark.area, { x: mark.area.x + mark.area.width, y: mark.area.y + mark.area.height }], 1)
    case 'text': return along([mark.at, { x: mark.at.x + mark.width, y: mark.at.y + mark.lines.length * mark.size * 1.25 }], mark.size)
    case 'comment': return along([mark.at], mark.size * 1.5)
  }
}
