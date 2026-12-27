import type { SaveInput } from '@shared/types'

export async function readDropped(data: DataTransfer): Promise<SaveInput | null> {
  const picture = [...data.files].find((file) => file.type.startsWith('image/'))
  const html = data.getData('text/html')
  const link = data.getData('text/uri-list').split('\n').find((line) => /^https?:/i.test(line))
  const text = data.getData('text/plain').trim()
  if (picture) return { kind: 'image', bytes: new Uint8Array(await picture.arrayBuffer()), pageUrl: link }
  const source = html && new DOMParser().parseFromString(html, 'text/html').querySelector('img')?.src
  if (source && /^https?:/i.test(source)) return { kind: 'url', url: source }
  if (link) return { kind: 'url', url: link.trim() }
  return text ? { kind: 'text', text } : null
}
