import type { Boards } from '../boards'
import type { EngineOptions } from '../contract'
import type { ItemRow, Library } from '../library'
import { readPicture, type MediaStore, type Picture } from '../media'
import { hostName, knownSiteName, parseWebUrl } from '../text'
import { Worker } from '../worker'
import { readWebPage, type PageFacts } from './metadata'
import { fetchPublic, type PageNetwork } from './network'

interface PageReaderParts {
  library: Library
  boards: Boards
  media: MediaStore
  network: PageNetwork
  decodeImage: EngineOptions['decodeImage']
  backoffMs: readonly number[]
  finished(): void
}

const concurrency = 4

export class PageReader {
  private readonly worker: Worker

  constructor(private readonly parts: PageReaderParts) {
    this.worker = new Worker({
      concurrency,
      backoffMs: parts.backoffMs,
      nextSeq: (busy) => parts.library.nextUnreadPage(busy),
      run: (seq, signal, isLastTry) => this.read(seq, signal, isLastTry),
      giveUp: (seq) => {
        parts.library.change(seq, { page: 'failed' })
        parts.finished()
      }
    })
  }

  wake(): void {
    this.worker.wake()
  }

  stop(): Promise<void> {
    return this.worker.stop()
  }

  private async read(seq: number, signal: AbortSignal, acceptPartial: boolean): Promise<void> {
    const { library, network, media, decodeImage } = this.parts
    const row = library.rowBySeq(seq)
    if (!row) return
    const facts = row.artwork_url ? null : await readWebPage(network, row.url, signal, acceptPartial)
    const bytes = facts ? facts.picture : (await fetchPublic(network, row.artwork_url, signal)).bytes
    signal.throwIfAborted()

    const picture = bytes && !row.media_ext ? await readPicture(bytes, decodeImage).catch(() => null) : null
    signal.throwIfAborted()
    if (picture) await media.write(row.id, picture)
    try {
      this.store(row, facts, picture)
    } catch (error) {
      if (picture) await media.remove(row.id, picture.ext)
      throw error
    }
    this.parts.finished()
  }

  private store(asked: ItemRow, facts: PageFacts | null, picture: Picture | null): void {
    const { library, boards } = this.parts
    const row = library.rowBySeq(asked.seq)
    if (!row) throw new Error('This item no longer exists.')
    const changes: Partial<ItemRow> = { page: 'read', text_version: row.text_version + 1 }
    if (picture) {
      const { ext, width, height, palette } = picture
      Object.assign(changes, { media_ext: ext, width, height, palette: JSON.stringify(palette) })
    }
    if (facts && row.type !== 'music') {
      const hasPicture = picture !== null || row.media_ext !== ''
      changes.type = facts.type === 'image' && !hasPicture ? 'link' : facts.type
      changes.artist = facts.artist
      changes.readable_text = facts.text
      if (facts.title && !row.title_edited && row.ai !== 'ready') changes.title = facts.title
      if (facts.siteName && row.source === siteFromAddress(row.url)) changes.source = facts.siteName
    }
    library.change(row.seq, changes)
    if (picture) boards.fitNewPicture(row.seq, picture.width, picture.height)
  }
}

export function siteFromAddress(address: string): string {
  const url = parseWebUrl(address)
  return url ? knownSiteName(url) || hostName(url) : ''
}
