import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { privateAiFile, readPrivateAi } from '../src/main/private-ai'

const folderWith = (text?: string) => {
  const folder = mkdtempSync(join(tmpdir(), 'crumbs-private-'))
  if (text !== undefined) writeFileSync(join(folder, privateAiFile), text)
  return folder
}

test('most people have no private setup', () => {
  expect(readPrivateAi(folderWith())).toBeUndefined()
})

test('reads a private setup', () => {
  const setup = { baseUrl: 'https://ai.example.com/v1/', model: 'm', embedModel: 'e', key: 'k' }
  expect(readPrivateAi(folderWith(JSON.stringify(setup)))).toEqual({ ...setup, baseUrl: 'https://ai.example.com/v1' })
})

test('a private setup without a key says so and never repeats the file', () => {
  const folder = folderWith(JSON.stringify({ baseUrl: 'https://ai.example.com/v1', model: 'm' }))
  expect(() => readPrivateAi(folder)).toThrow('ai.local.json needs "key".')
})
