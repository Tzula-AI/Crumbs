import { inputOfText } from '@shared/copied'
import type { SaveInput } from '@shared/types'

const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export interface Dropped {
  files: File[]
  inputs: SaveInput[]
}

export async function readDropped(data: DataTransfer): Promise<Dropped> {
  const files = [...data.files]
  const link = data.getData('text/uri-list').split(/\r?\n/).find((line) => /^https?:/i.test(line))?.trim()
  const input = inputOfText(data.getData('text/plain'))
  const html = data.getData('text/html')
  const page = html ? new DOMParser().parseFromString(html, 'text/html').body : null
  const webPicture = page && !page.textContent?.trim() ? page.querySelector('img')?.src : undefined
  if (webPicture && files.length === 1 && PICTURES.has(files[0].type)) {
    const bytes = new Uint8Array(await files[0].arrayBuffer())
    return { files: [], inputs: [{ kind: 'image', bytes, pageUrl: link }] }
  }
  if (files.length) return { files, inputs: [] }
  if (webPicture && /^https?:/i.test(webPicture)) return { files, inputs: [{ kind: 'url', url: webPicture }] }
  if (link) return { files, inputs: [{ kind: 'url', url: link }] }
  return { files, inputs: input ? [input] : [] }
}
