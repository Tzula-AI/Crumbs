import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { installedIn, markVerified } from '../../src/main/local/installed'
import { modelFiles, pictureFiles, textFiles, type ModelFile } from '../../src/main/local/manifest'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'crumbs-models-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function place(files: readonly ModelFile[]): void {
  for (const { name, bytes } of files) {
    writeFileSync(join(dir, name), '')
    truncateSync(join(dir, name), bytes)
  }
}

test('an installation from before the text or sound models counts as having the ones it has', async () => {
  expect(await installedIn(dir)).toBe('none')
  place(pictureFiles)
  expect(await installedIn(dir)).toBe('none')
  writeFileSync(join(dir, 'verified.json'), JSON.stringify(pictureFiles.map(({ name, sha256 }) => [name, sha256])))
  expect(await installedIn(dir)).toBe('pictures')
  place([...pictureFiles, ...textFiles])
  expect(await installedIn(dir)).toBe('pictures')
  writeFileSync(join(dir, 'verified.json'), JSON.stringify([...pictureFiles, ...textFiles].map(({ name, sha256 }) => [name, sha256])))
  expect(await installedIn(dir)).toBe('text')
  place(modelFiles)
  expect(await installedIn(dir)).toBe('text')
  await markVerified(dir)
  expect(await installedIn(dir)).toBe('all')
  truncateSync(join(dir, 'meaning.onnx_data'), 10)
  expect(await installedIn(dir)).toBe('pictures')
  truncateSync(join(dir, 'pictures.onnx'), 10)
  expect(await installedIn(dir)).toBe('none')
})
