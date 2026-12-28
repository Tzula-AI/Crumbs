import { randomUUID } from 'node:crypto'
import { titleFromFileName } from '@shared/screenshot-names'
import type { HexColor, SaveInput } from '@shared/types'
import { hexToLab } from './colors'
import { cleanComponent, ownWords } from './component'
import type { EngineOptions } from './contract'
import { droppedFileType, recordingType } from './filetypes'
import type { ItemRow, Library, NewItem } from './library'
import { previewOfFile, readPicture, type MediaStore } from './media'
import { siteFromAddress } from './page/reader'
import { drawSwatch, maxSwatchColors } from './swatch'
import { hostName, parseWebUrl, shorten } from './text'

interface SaveParts {
  library: Library
  media: MediaStore
  decodeImage: EngineOptions['decodeImage']
  startingAiState(): Pick<ItemRow, 'ai' | 'ai_error'>
  beforeInsert(id: string): void
}

type ItemBasics = Omit<NewItem, 'id' | 'source' | 'is_private' | 'ai' | 'ai_error' | 'title_edited' | 'created_at'>

const maxTitle = 200
const maxFileBytes = 500 * 1024 * 1024
const maxWaveformPoints = 1000

export async function saveItem(input: SaveInput, parts: SaveParts): Promise<ItemRow> {
  const basics = await basicsFor(input, parts.decodeImage)
  const givenTitle = input.kind === 'music' ? '' : shorten(input.title ?? '', maxTitle)
  const id = randomUUID()
  const { picture, original } = basics
  const files = { id, pictures: picture ? [{ key: '', ext: picture.ext, thumbExt: picture.thumbExt }] : [], originalExt: original?.ext ?? '' }
  try {
    if (picture) await parts.media.writePicture(id, '', picture)
    if (original) await parts.media.writeOriginal(id, original.ext, original.bytes)
    parts.beforeInsert(id)
    return parts.library.insert({
      ...basics,
      ...(givenTitle && { title: givenTitle }),
      title_edited: givenTitle ? 1 : 0,
      id,
      created_at: savedAt(input.createdAt, parts.library.now()),
      source: input.source?.trim() || siteFromAddress(basics.url),
      is_private: input.isPrivate ? 1 : 0,
      ...(input.isPrivate ? { ai: 'off', ai_error: '' } : parts.startingAiState())
    })
  } catch (error) {
    await parts.media.remove(files)
    throw error
  }
}

async function basicsFor(input: SaveInput, decodeImage: EngineOptions['decodeImage']): Promise<ItemBasics> {
  if ('bytes' in input && input.bytes.byteLength > maxFileBytes) {
    throw new Error('This file is larger than 500 MB, so it was not saved.')
  }
  const note = input.note?.trim() ?? ''
  const pageUrl = parseWebUrl(input.pageUrl ?? '')?.href ?? ''
  const pageTitle = titleFromFileName(shorten(input.pageTitle ?? '', maxTitle))
  const plain = {
    note,
    url: pageUrl,
    artist: '',
    artwork_url: '',
    page: 'none',
    picture: null,
    original: null,
    file_name: '',
    duration_ms: 0,
    waveform: '[]',
    component: ''
  } as const

  switch (input.kind) {
    case 'image': {
      const picture = await readPicture(input.bytes, decodeImage)
      return { ...plain, type: 'image', title: pageTitle || firstLine(note) || 'Picture', picture }
    }
    case 'component': {
      const picture = await readPicture(input.bytes, decodeImage)
      const component = cleanComponent(input.component)
      const title = ownWords(component) || component.name || pageTitle || firstLine(note) || 'Component'
      return { ...plain, type: 'component', title, picture, component: JSON.stringify(component) }
    }
    case 'video': {
      const type = recordingType('video', input.bytes, input.mime)
      const poster = await readPicture(input.poster, decodeImage).catch(() => null)
      const hasSize = input.width > 0 && input.height > 0
      return {
        ...plain,
        type: 'video',
        title: pageTitle || firstLine(note) || 'Video',
        picture: poster && hasSize ? { ...poster, width: Math.round(input.width), height: Math.round(input.height) } : poster,
        original: { ...type, bytes: input.bytes },
        duration_ms: wholeMs(input.durationMs)
      }
    }
    case 'sound':
      return {
        ...plain,
        type: 'sound',
        title: pageTitle || firstLine(note) || 'Sound',
        original: { ...recordingType('sound', input.bytes, input.mime), bytes: input.bytes },
        duration_ms: wholeMs(input.durationMs),
        waveform: JSON.stringify(cleanWaveform(input.waveform))
      }
    case 'colour': {
      const colors = cleanColors(input.colors)
      const title = colors.map((color) => color.toUpperCase()).join(', ')
      return { ...plain, type: 'colour', title, picture: { ...drawSwatch(colors), thumb: null, thumbExt: '', ext: 'png', palette: colors } }
    }
    case 'file': {
      const name = cleanFileName(input.name)
      return {
        ...plain,
        type: 'file',
        title: name,
        file_name: name,
        picture: await previewOfFile(input.bytes, decodeImage),
        original: { ...droppedFileType(name, input.mime), bytes: input.bytes }
      }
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

function savedAt(given: number | undefined, now: number): number {
  return given !== undefined && Number.isFinite(given) && given > 0 ? Math.min(Math.round(given), now) : now
}

function wholeMs(ms: number): number {
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0
}

function cleanWaveform(points: readonly number[]): number[] {
  return Array.from(points.slice(0, maxWaveformPoints), (point) =>
    Number.isFinite(point) ? Math.min(1, Math.max(0, point)) : 0
  )
}

function cleanColors(colors: readonly HexColor[]): HexColor[] {
  const clean = [...new Set(colors.map((color) => color.toLowerCase() as HexColor))]
  if (!clean.length || !clean.every((color) => hexToLab(color))) throw new Error('This color could not be read.')
  if (clean.length > maxSwatchColors) throw new Error(`Save at most ${maxSwatchColors} colors at once.`)
  return clean
}

function cleanFileName(name: string): string {
  const lastPart = name.split(/[/\\]/).at(-1) ?? ''
  return lastPart.replace(/\p{Cc}/gu, '').trim().slice(-maxTitle) || 'File'
}

function firstLine(text: string): string {
  return shorten(text.trim().split('\n', 1)[0], 60)
}
