import { randomUUID } from 'node:crypto'
import type { SaveInput } from '@shared/types'
import type { EngineOptions } from './contract'
import type { ItemRow, Library, NewItem } from './library'
import { readPicture, type MediaStore } from './media'
import { siteFromAddress } from './page/reader'
import { hostName, parseWebUrl, shorten } from './text'

interface SaveParts {
  library: Library
  media: MediaStore
  decodeImage: EngineOptions['decodeImage']
  startingAiState(): Pick<ItemRow, 'ai' | 'ai_error'>
}

type ItemBasics = Pick<NewItem, 'type' | 'title' | 'note' | 'url' | 'artist' | 'artwork_url' | 'page' | 'picture'>

const maxTitle = 200

export async function saveItem(input: SaveInput, parts: SaveParts): Promise<ItemRow> {
  const basics = await basicsFor(input, parts.decodeImage)
  const id = randomUUID()
  const { picture } = basics
  if (picture) await parts.media.write(id, picture)
  try {
    return parts.library.insert({
      ...basics,
      id,
      source: input.source?.trim() || siteFromAddress(basics.url),
      ...parts.startingAiState()
    })
  } catch (error) {
    if (picture) await parts.media.remove(id, picture.ext)
    throw error
  }
}

async function basicsFor(input: SaveInput, decodeImage: EngineOptions['decodeImage']): Promise<ItemBasics> {
  const note = input.note?.trim() ?? ''
  const pageUrl = parseWebUrl(input.pageUrl ?? '')?.href ?? ''
  const pageTitle = shorten(input.pageTitle ?? '', maxTitle)
  const plain = { note, url: pageUrl, artist: '', artwork_url: '', page: 'none', picture: null } as const

  switch (input.kind) {
    case 'image': {
      const picture = await readPicture(input.bytes, decodeImage)
      return { ...plain, type: 'image', title: pageTitle || firstLine(note) || 'Picture', picture }
    }
    case 'url': {
      const url = parseWebUrl(input.url)
      if (!url) throw new Error('Only web links can be saved.')
      return { ...plain, type: 'link', title: pageTitle || hostName(url), url: url.href, page: 'pending' }
    }
    case 'text': {
      const text = input.text.trim()
      if (!text) throw new Error('Write something to save.')
      if (parseWebUrl(text)) return basicsFor({ ...input, kind: 'url', url: text }, decodeImage)
      return { ...plain, type: 'note', title: firstLine(text), note: note ? `${text}\n\n${note}` : text }
    }
    case 'music': {
      const url = parseWebUrl(input.url ?? '')?.href ?? pageUrl
      const artwork = parseWebUrl(input.artworkUrl ?? '')?.href ?? ''
      const embedded = /^data:image\/[\w.+-]+;base64,(.+)$/s.exec(input.artworkUrl ?? '')?.[1]
      const picture = embedded ? await readPicture(Buffer.from(embedded, 'base64'), decodeImage).catch(() => null) : null
      return {
        ...plain,
        type: 'music',
        title: shorten(input.title, maxTitle) || 'Unknown track',
        artist: shorten(input.artist, maxTitle),
        url,
        artwork_url: artwork,
        page: !picture && (artwork || url) ? 'pending' : 'none',
        picture
      }
    }
  }
}

function firstLine(text: string): string {
  return shorten(text.trim().split('\n', 1)[0], 60)
}
