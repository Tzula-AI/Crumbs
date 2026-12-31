import { pathToFileURL } from 'node:url'
import { clipboard, ClipboardItem } from 'electron'
import type { SavedLook } from '@shared/capture'
import type { Item, SaveInput } from '@shared/types'
import { lookOf } from '../capture/looks'
import { filesAt, readFromFolder } from '../folders'
import { chooseCopied, copiedLink, isSecret, type Clip } from './choose'

type ReadMedia = (bytes: Uint8Array, mime: string, name: string) => Promise<SaveInput>

export interface Copied {
  look: SavedLook
  saveWith(save: (input: SaveInput) => Promise<Item>): Promise<Item>[]
}

async function lookAtClipboard(): Promise<Clip> {
  const items = await clipboard.read()
  return {
    types: items.flatMap(({ types }) => types),
    read: async (type) => {
      const found = await items.find(({ types }) => types.includes(type))?.getType(type).catch(() => null)
      if (!found) return new Uint8Array()
      return found instanceof Blob ? new Uint8Array(await found.arrayBuffer()) : new TextEncoder().encode(found.url)
    }
  }
}

export const linkOnClipboard = async (): Promise<string> => copiedLink(await lookAtClipboard())
export const isClipboardSecret = async (): Promise<boolean> => isSecret(await lookAtClipboard())

export async function copyPicture(png: Uint8Array): Promise<void> {
  if (!png.length) throw new Error('This picture could not be copied.')
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
}

export async function pictureOnClipboard(): Promise<Uint8Array | null> {
  const clip = await lookAtClipboard()
  return clip.types.includes('image/png') ? clip.read('image/png') : null
}

export const copyFileAt = (path: string): Promise<void> => clipboard.write([new ClipboardItem({ 'text/uri-list': pathToFileURL(path).href })])

export async function readCopied(readMedia: ReadMedia): Promise<Copied> {
  const choice = await chooseCopied(await lookAtClipboard(), process.platform)
  if ('input' in choice) return one(choice.input)
  const read = async (path: string): Promise<SaveInput> => {
    const { bytes, mime, name } = await readFromFolder(path)
    return /^(image|video|audio)\//.test(mime) ? readMedia(bytes, mime, name) : { kind: 'file', bytes, mime, name }
  }
  const files = await filesAt(choice.files)
  if (files.length === 1) return one(await read(files[0]))
  return {
    look: { look: 'words', words: `${files.length} files` },
    saveWith: (save) => {
      let before: Promise<unknown> = Promise.resolve()
      return files.map((path) => {
        const saving = before.then(() => read(path)).then(save)
        before = saving.catch(() => {})
        return saving
      })
    }
  }
}

const one = (input: SaveInput): Copied => ({ look: lookOf(input), saveWith: (save) => [save(input)] })
