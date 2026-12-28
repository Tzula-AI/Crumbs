import { readSound, readVideo } from '@/capture/media-details'
import type { SaveInput } from '@shared/types'

const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export async function readFile(file: File): Promise<SaveInput> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const pageTitle = file.name.replace(/\.[^.]+$/, '')
  const mime = file.type
  if (PICTURES.has(mime)) return { kind: 'image', bytes, pageTitle }
  try {
    if (mime.startsWith('video/')) return { kind: 'video', bytes, mime, pageTitle, ...(await readVideo(file)) }
    if (mime.startsWith('audio/')) return { kind: 'sound', bytes, mime, pageTitle, ...(await readSound(bytes)) }
  } catch {
    return { kind: 'file', bytes, name: file.name, mime }
  }
  return { kind: 'file', bytes, name: file.name, mime }
}
