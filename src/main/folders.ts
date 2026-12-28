import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { droppedFileType } from './engine/filetypes'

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

export async function readFromFolder(path: string): Promise<{ bytes: Uint8Array; name: string; mime: string }> {
  const name = basename(path)
  return { bytes: await readFile(path), name, mime: droppedFileType(name, '').mime }
}
