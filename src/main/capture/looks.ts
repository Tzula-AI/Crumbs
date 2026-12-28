import { nativeImage } from 'electron'
import type { SavedLook } from '@shared/capture'
import type { SaveInput } from '@shared/types'
import { thumbOf } from './picture'

const pictureLook = (bytes: Uint8Array, fallback: string): SavedLook => {
  const picture = nativeImage.createFromBuffer(Buffer.from(bytes))
  return picture.isEmpty() ? { look: 'words', words: fallback } : { look: 'picture', thumb: thumbOf(picture) }
}

export function lookOf(input: SaveInput): SavedLook {
  switch (input.kind) {
    case 'image':
    case 'component': return pictureLook(input.bytes, 'Picture')
    case 'video': return pictureLook(input.poster, 'Video')
    case 'sound': return { look: 'words', words: input.title ?? 'Sound' }
    case 'url': return { look: 'words', words: input.url.replace(/^https?:\/\/(www\.)?/i, '') }
    case 'text': return { look: 'words', words: input.text }
    case 'file': return { look: 'words', words: input.name }
    case 'colour': return { look: 'colours', colors: input.colors }
    case 'music': return input.artworkUrl ? { look: 'picture', thumb: input.artworkUrl } : { look: 'words', words: input.title }
  }
}
