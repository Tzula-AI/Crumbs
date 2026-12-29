import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { InstalledModels } from '../engine/contract'
import { modelFiles, pictureFiles, textFiles, type ModelFile } from './manifest'

const verifiedFile = 'verified.json'

export async function installedIn(dir: string): Promise<InstalledModels> {
  const verified = await readFile(join(dir, verifiedFile), 'utf8').catch(() => '')
  const has = async (files: readonly ModelFile[]) => {
    const sizes = await Promise.all(files.map(({ name }) => stat(join(dir, name)).catch(() => null)))
    return files.every(({ name, bytes, sha256 }, at) => verified.includes(JSON.stringify([name, sha256])) && sizes[at]?.size === bytes)
  }
  if (!(await has(pictureFiles))) return 'none'
  if (!(await has(textFiles))) return 'pictures'
  return (await has(modelFiles)) ? 'all' : 'text'
}

export function markVerified(dir: string): Promise<void> {
  return writeFile(join(dir, verifiedFile), JSON.stringify(modelFiles.map(({ name, sha256 }) => [name, sha256])))
}
