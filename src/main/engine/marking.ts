import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Size } from '@shared/capture'
import { markupProblem, readMarks, type Mark, type Markup, type MarkupSave } from '@shared/marks'
import type { EngineOptions } from './contract'
import type { Library } from './library'
import { finishedPicture } from './markups'
import { isMoving, readPicture, type MediaStore, type StoredPicture } from './media'

interface MarkingParts {
  library: Library
  media: MediaStore
  decodeImage: EngineOptions['decodeImage']
}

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

  save(id: string, page: number, given: MarkupSave): Promise<number> {
    const saving = (this.saves.get(id) ?? Promise.resolve()).then(() => this.write(id, page, given)).catch(sayPlainly)
    const settled = saving.then(() => undefined, () => undefined).then(() => {
      if (this.saves.get(id) === settled) this.saves.delete(id)
    })
    this.saves.set(id, settled)
    return saving
  }

  private async write(id: string, page: number, given: MarkupSave): Promise<number> {
    const { library, media } = this.parts
    const { problem } = await this.read(id, page)
    if (problem) throw new Error(problem)
    const { picture: original, size } = this.originalOf(id, page)
    const marks = readMarks(given.marks, size)
    if (marks.length > 0 !== !!given.picture) throw new Error(notSaved)
    const finished = given.picture && (await this.writeFinished(id, given.picture, size))
    let old: StoredPicture | null
    try {
      const before = library.setMarkup(id, {
        picture: original.key, revision: given.revision + 1, marks: JSON.stringify(marks),
        shown_key: finished?.key ?? '', shown_ext: finished?.ext ?? '', shown_thumb_ext: finished?.thumbExt ?? ''
      })
      old = before && finishedPicture(before)
    } catch (error) {
      if (finished) await media.remove({ id, pictures: [finished], originalExt: '' })
      throw error
    }
    if (old) await media.remove({ id, pictures: [old], originalExt: '' }).catch(() => undefined)
    return given.revision + 1
  }

  private async writeFinished(id: string, bytes: Uint8Array, size: Size): Promise<StoredPicture> {
    const { media, decodeImage } = this.parts
    const picture = await readPicture(bytes, decodeImage)
    if (picture.width !== size.width || picture.height !== size.height) throw new Error(notSaved)
    const key = randomUUID()
    await media.writePicture(id, key, picture)
    return { key, ext: picture.ext, thumbExt: picture.thumbExt }
  }

  private originalOf(id: string, page: number): { picture: StoredPicture; size: Size } {
    const { library } = this.parts
    const row = library.keptRow(id)
    const picture = Number.isSafeInteger(page) ? library.originalPictureOf(row, page) : null
    if (!picture) throw new Error('This has no picture.')
    return { picture, size: page === 0 ? { width: row.width, height: row.height } : library.pageSize(row.seq, page) }
  }
}
