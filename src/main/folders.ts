import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { droppedFileType, maxFileBytes, TOO_LARGE } from './engine/filetypes'

const MOST_FILES = 50

export async function filesInFolder(path: string): Promise<string[] | null> {
  if (!(await stat(path).catch(() => null))?.isDirectory()) return null
  const entries = await readdir(path, { withFileTypes: true }).catch(() => {
    throw new Error('This folder could not be read.')
  })
  const files = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.')).map(({ name }) => join(path, name))
  if (!files.length) throw new Error('This folder has no files to save.')
  if (files.length > MOST_FILES) throw new Error(`This folder has more than ${MOST_FILES} files.`)
  return files.sort((one, other) => one.localeCompare(other, undefined, { numeric: true }))
}

export async function filesAt(paths: readonly string[]): Promise<string[]> {
  const files = (await Promise.all(paths.map(async (path) => (await filesInFolder(path)) ?? [path]))).flat()
  if (files.length > MOST_FILES) throw new Error(`Copy at most ${MOST_FILES} files at once.`)
  return files
}

export async function readFromFolder(path: string): Promise<{ bytes: Uint8Array; name: string; mime: string }> {
  const name = basename(path)
  const found = await stat(path).catch(() => null)
  if (!found?.isFile()) throw new Error(`${name} could not be read.`)
  if (found.size > maxFileBytes) throw new Error(TOO_LARGE)
  return { bytes: await readFile(path), name, mime: droppedFileType(name, '').mime }
}
