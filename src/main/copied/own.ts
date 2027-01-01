import { createHash } from 'node:crypto'

type Saving = Promise<{ id: string }>

export class OwnCopy {
  private held: { saving: Saving; page: number; print: string } | null = null
  private last: Promise<unknown> = Promise.resolve()

  constructor(private readonly pictureOnClipboard: () => Promise<Uint8Array | null>) {}

  put(saving: Saving, write: () => Promise<void>, page = 0): Promise<void> {
    const writing = this.last.then(write)
    this.last = writing.then(async () => {
      this.held = { saving, page, print: await this.print() }
    }).catch(() => { this.held = null })
    return writing
  }

  async replace(id: string, page: number, write: () => Promise<void>): Promise<boolean> {
    const checking = this.last.then(async () => {
      const { held } = this
      return held !== null && held.page === page && (await held.saving).id === id && held.print !== '' && held.print === (await this.print())
    }).catch(() => false)
    const writing = checking.then(async (isOurs) => {
      if (isOurs) await write()
      return isOurs
    })
    this.last = writing.then(async (isOurs) => {
      if (isOurs) this.held = { saving: Promise.resolve({ id }), page, print: await this.print() }
    }).catch(() => { this.held = null })
    return writing
  }

  private async print(): Promise<string> {
    const picture = await this.pictureOnClipboard()
    return picture ? createHash('sha256').update(picture).digest('hex') : ''
  }
}
