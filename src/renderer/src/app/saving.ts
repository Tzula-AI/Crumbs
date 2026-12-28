import type { Item, SaveInput } from '@shared/types'
import type { Route } from './route'

export type Place = Pick<Route, 'boardId' | 'styleId'>

async function alsoInStyle({ styleId }: Place, saved: Item[]): Promise<void> {
  if (styleId && saved.length) await window.crumbs.addToStyle(styleId, saved.map(({ id }) => id))
}

export async function saveIn(place: Place, input: SaveInput): Promise<void> {
  await alsoInStyle(place, [await window.crumbs.save({ ...input, boardId: place.boardId || undefined })])
}

export async function saveFilesIn(place: Place, files: File[]): Promise<void> {
  if (files.length) await alsoInStyle(place, await window.crumbs.saveFiles(files, { boardId: place.boardId || undefined }))
}

export async function saveCopiedIn(place: Place): Promise<void> {
  await alsoInStyle(place, await window.crumbs.saveCopied(place.boardId || undefined))
}
