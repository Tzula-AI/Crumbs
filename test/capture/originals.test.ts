import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { filesInFolder, readFromFolder } from '../../src/main/folders'
import { copyWithOriginalName, opensSafely, originalName, removeOldCopies } from '../../src/main/originals'
import type { Item } from '../../src/shared/types'

let folder = ''
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'crumbs-files-')) })
afterEach(() => rm(folder, { recursive: true, force: true }))

test('a file keeps its own name', () => {
  expect(originalName({ fileName: 'Price list.PDF', title: '' }, '/x/1.pdf')).toBe('Price list.PDF')
  expect(originalName({ fileName: '', title: 'Walnut chair' }, '/x/1.png')).toBe('Walnut chair.png')
  expect(originalName({ fileName: '', title: '' }, '/x/1.png')).toBe('Crumbs.png')
})

test('a name can not leave its folder or hide what the file is', () => {
  expect(originalName({ fileName: '../../.bashrc', title: '' }, '/x/1.bin')).not.toMatch(/\/|^\./)
  expect(originalName({ fileName: 'photo.png', title: '' }, '/x/1.sh')).toBe('photo.png.sh')
  expect(originalName({ fileName: 'annual\u202efdp.sh', title: '' }, '/x/1.sh')).toBe('annual fdp.sh')
})

test('programs, scripts and web pages are never opened', () => {
  for (const name of ['a.sh', 'a.desktop', 'a.AppImage', 'a.exe', 'a.py', 'a.js', 'a.html', 'a.svg', 'a.jar', 'a.docm', 'a.bin', 'a']) expect(opensSafely(name)).toBe(false)
  for (const name of ['a.pdf', 'a.PNG', 'a.mp4', 'a.docx', 'a.zip']) expect(opensSafely(name)).toBe(true)
})

test('opening makes a copy and leaves the saved file alone', async () => {
  const stored = join(folder, 'stored.txt')
  await writeFile(stored, 'words')
  const copy = await copyWithOriginalName(join(folder, 'opened'), { id: 'one', fileName: 'notes.txt', title: '' } as Item, stored)
  expect(basename(copy)).toBe('notes.txt')
  await writeFile(copy, 'changed')
  expect(await readFile(stored, 'utf8')).toBe('words')
})

test('a marked picture and its original never share a copy', async () => {
  const id = '00c105a3-bbf0-476f-b659-81d121f62fc6'
  const [plain, marked] = [join(folder, `${id}.png`), join(folder, `${id}.9041632a.png`)]
  await writeFile(plain, 'plain')
  await writeFile(marked, 'marked')
  await utimes(plain, 1, 1)
  const item = { id, fileName: '', title: 'Orders' } as Item
  const read = async (stored: string) => readFile(await copyWithOriginalName(join(folder, 'opened'), item, stored), 'utf8')
  expect([await read(plain), await read(marked), await read(plain)]).toEqual(['plain', 'marked', 'plain'])
  expect(basename(await copyWithOriginalName(join(folder, 'opened'), item, marked))).toBe('Orders.png')
})

test('old copies are removed and new ones stay', async () => {
  await mkdir(join(folder, 'old'))
  await mkdir(join(folder, 'new'))
  await utimes(join(folder, 'old'), 1, 1)
  await removeOldCopies(folder)
  await expect(stat(join(folder, 'old'))).rejects.toThrow()
  expect((await stat(join(folder, 'new'))).isDirectory()).toBe(true)
})

test('a folder gives its own files, one level deep', async () => {
  await mkdir(join(folder, 'deeper'))
  for (const name of ['b10.md', 'b2.txt', '.hidden', 'deeper/c.txt']) await writeFile(join(folder, name), name)
  const files = await filesInFolder(folder)
  expect(files?.map((file) => basename(file))).toEqual(['b2.txt', 'b10.md'])
  expect(await readFromFolder(files![0])).toMatchObject({ name: 'b2.txt', mime: 'text/plain' })
  expect(await filesInFolder(join(folder, 'b2.txt'))).toBeNull()
})

test('an empty or very full folder says so', async () => {
  await expect(filesInFolder(folder)).rejects.toThrow('no files')
  for (let index = 0; index < 50; index++) await writeFile(join(folder, `${index}.txt`), '')
  expect(await filesInFolder(folder)).toHaveLength(50)
  await writeFile(join(folder, 'one more.txt'), '')
  await expect(filesInFolder(folder)).rejects.toThrow('more than 50 files')
})
