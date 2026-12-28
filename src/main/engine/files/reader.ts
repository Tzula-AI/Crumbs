import { open } from 'node:fs/promises'
import type { ItemRow, Library } from '../library'
import type { MediaStore } from '../media'
import { textOfPdf } from './pdf'
import { plainTextOf } from './text'

const maxTextBytes = 1024 * 1024
const maxPdfBytes = 30 * 1024 * 1024
const maxStoredText = 200_000

export class FileTexts {
  private working: Promise<void> | null = null
  private isStopped = false

  constructor(
    private readonly library: Library,
    private readonly media: MediaStore,
    private readonly changed: () => void
  ) {}

  wake(): void {
    this.working ??= this.readAll().finally(() => (this.working = null))
  }

  async stop(): Promise<void> {
    this.isStopped = true
    await this.working
  }

  private async readAll(): Promise<void> {
    for (let file = this.next(); file; file = this.next()) {
      const text = await textOfFile(this.media.originalPath(file.id, file.file_ext)).catch(() => '')
      this.library.setFileText(file.seq, text.slice(0, maxStoredText))
      if (text) this.changed()
    }
  }

  private next(): Pick<ItemRow, 'seq' | 'id' | 'file_ext'> | null {
    return this.isStopped ? null : this.library.nextUnreadFile()
  }
}

async function textOfFile(path: string): Promise<string> {
  const file = await open(path)
  try {
    const { size } = await file.stat()
    const start = await file.read(Buffer.alloc(Math.min(size, maxTextBytes)), { position: 0 })
    const bytes = start.buffer.subarray(0, start.bytesRead)
    if (!bytes.subarray(0, 1024).includes('%PDF-')) return plainTextOf(bytes)
    return size <= maxPdfBytes ? await textOfPdf(await file.readFile(), maxStoredText) : ''
  } finally {
    await file.close()
  }
}
