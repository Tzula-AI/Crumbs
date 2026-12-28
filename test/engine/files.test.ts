import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { deflateSync } from 'node:zlib'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Engine } from '../../src/main/engine/contract'
import { textOfPdf } from '../../src/main/engine/files/pdf'
import { eventually, exampleAi, fakeAi, fakePng, settled, testSpace, type TestSpace } from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const saveFile = (engine: Engine, name: string, bytes: Uint8Array) => engine.save({ kind: 'file', name, mime: '', bytes })

async function readable(engine: Engine, id: string): Promise<string> {
  await eventually(() => {
    const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
    const row = db.prepare('SELECT 1 FROM file_texts JOIN items ON seq = item_seq WHERE id = ?').get(id)
    db.close()
    return row !== undefined
  })
  return (await engine.get(id))!.readableText
}

test.each<[string, Uint8Array, string]>([
  ['notes.txt', Buffer.from('The harbour in Valparaíso'), 'The harbour in Valparaíso'],
  ['marked.txt', Buffer.from('\ufeffThe harbour'), 'The harbour'],
  ['list.csv', Buffer.from('name,place\nharbour,Chile'), 'name,place\nharbour,Chile'],
  ['data.json', Buffer.from('{"harbour": true}'), '{"harbour": true}'],
  ['Makefile', Buffer.from('harbour:\n\techo hi'), 'harbour:\n\techo hi'],
  ['windows.txt', Buffer.from(`\ufeffharbour żółw`, 'utf16le'), 'harbour żółw'],
  ['older-mac.txt', Buffer.from('\ufeffharbour żółw', 'utf16le').swap16(), 'harbour żółw'],
  ['legacy.txt', Buffer.from('harbour caf\xe9 \x93quoted\x94', 'latin1'), 'harbour café “quoted”'],
  ['page.html', Buffer.from('<!doctype html><title>Quay</title><style>p{}</style><p>The harbour</p>'), 'Quay\nThe harbour']
])('the text in %s can be searched and read', async (name, bytes, text) => {
  const engine = await space.open()
  const { id } = await saveFile(engine, name, bytes)
  expect(await readable(engine, id)).toBe(text)
  expect((await engine.query({ text: 'harbour' })).items.map((item) => item.id)).toEqual([id])
})

test.each<[string, Uint8Array]>([
  ['archive.zip', Buffer.from('PK\x03\x04 harbour')],
  ['noise.txt', Uint8Array.from({ length: 400 }, (_, index) => 0x80 + (index % 0x80))],
  ['letter.rtf', Buffer.from('{\\rtf1 harbour}')],
  ['drawing.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><text>harbour</text></svg>')],
  ['empty.txt', new Uint8Array(0)],
  ['broken.pdf', Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 1 0 R >> stream')]
])('%s adds no words', async (name, bytes) => {
  const engine = await space.open()
  const { id } = await saveFile(engine, name, bytes)
  expect(await readable(engine, id)).toBe('')
  expect((await engine.query({ text: 'harbour' })).items).toEqual([])
})

test('a very long text is read up to a limit, even when the limit cuts a letter in two', async () => {
  const engine = await space.open()
  const start = `early ${'ż '.repeat(50_000)}deepword `
  const { id } = await saveFile(engine, 'long.txt', Buffer.from(`${start}${'ż'.repeat(600_000)} unreachable`))
  expect(await readable(engine, id)).toHaveLength(20_000)
  expect((await engine.query({ text: 'deepword' })).total).toBe(1)
  expect((await engine.query({ text: 'unreachable' })).total).toBe(0)
})

test('files saved before this could be read are read at the next start, once', async () => {
  const engine = await space.open()
  const { id } = await saveFile(engine, 'old.txt', Buffer.from('forgotten harbour'))
  await readable(engine, id)
  await engine.close()
  const db = new DatabaseSync(join(space.dir, 'crumbs.db'))
  db.exec('DELETE FROM file_texts')
  db.close()
  const reopened = await space.open()
  expect(await readable(reopened, id)).toBe('forgotten harbour')
})

test('words in a file stay searchable after AI and edits, and never go to the AI service', async () => {
  const ai = fakeAi()
  const engine = await space.open({ privateAi: exampleAi, fetch: ai.fetch })
  const { id } = await saveFile(engine, 'keys.txt', Buffer.from('hush harbour'))
  expect(await readable(engine, id)).toBe('hush harbour')
  await settled(engine, id)
  await engine.update(id, { note: 'from the office' })
  await engine.retryAi(id)
  await settled(engine, id)
  await engine.ask('What is in keys.txt?').catch(() => undefined)
  expect((await engine.query({ text: 'hush' })).total).toBe(1)
  expect(await engine.get(id)).toMatchObject({ readableText: 'hush harbour', note: 'from the office' })
  expect(ai.chats.length).toBeGreaterThan(1)
  expect(JSON.stringify(ai.requests)).toContain('keys.txt')
  expect(JSON.stringify(ai.requests)).not.toContain('harbour')
})

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name))

test('text in PDFs printed by Chromium and LibreOffice is found', async () => {
  const engine = await space.open()
  const printed = await saveFile(engine, 'printed.pdf', fixture('chromium.pdf'))
  const written = await saveFile(engine, 'written.pdf', fixture('libreoffice.pdf'))
  const text = await readable(engine, printed.id)
  expect(text).toContain('Its official finish is “office fluff”')
  expect(text).toContain('Zażółć gęślą jaźń')
  expect(text).toContain('日本語の椅子')
  expect(await readable(engine, written.id)).toContain('the harbour lights were photographed in Valparaíso.')
  expect((await engine.query({ text: 'marmalade' })).items.map((item) => item.id)).toEqual([printed.id])
})

function smallPdf(content: string, font = '/Type /Font /Subtype /Type1 /BaseFont /Helvetica', trailer = ''): Buffer {
  const packed = deflateSync(Buffer.from(content, 'latin1')).toString('latin1')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 2 0 R] /Count 1 /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>',
    `<< /Length ${packed.length} /Filter /FlateDecode >>\nstream\n${packed}\nendstream`,
    `<< ${font} >>`
  ]
  return Buffer.from(`%PDF-1.4\n${objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`).join('')}trailer << /Root 1 0 R ${trailer} >>`, 'latin1')
}

test('lines, gaps and escapes in a PDF become plain text', async () => {
  const pdf = smallPdf(String.raw`BT /F1 10 Tf 50 700 Td [(Har) 20 (bour) -400 (li\147hts)] TJ 0 -14 Td (\(second\)) Tj ET`)
  expect(await textOfPdf(pdf, 1000)).toBe('Harbour lights\n(second)')
})

test('a PDF that is locked, unreadable or cut short gives no words', async () => {
  const words = 'BT /F1 10 Tf (Harbour) Tj ET'
  expect(await textOfPdf(smallPdf(words), 1000)).toBe('Harbour')
  expect(await textOfPdf(smallPdf(words, undefined, '/Encrypt 9 0 R'), 1000)).toBe('')
  expect(await textOfPdf(smallPdf(String.raw`BT /F1 10 Tf (\001\002\003\004ab) Tj ET`), 1000)).toBe('')
  expect(await textOfPdf(smallPdf(words, '/Type /Font /Subtype /Type0'), 1000)).toBe('')
  const whole = fixture('chromium.pdf')
  for (const share of [0.1, 0.5, 0.9]) expect(typeof (await textOfPdf(whole.subarray(0, whole.length * share), 1000))).toBe('string')
})

test('a hostile PDF is given up on quickly', async () => {
  const start = performance.now()
  await textOfPdf(Buffer.from(`%PDF-1.4\n${'0'.repeat(2_000_000)}`), 1000)
  await textOfPdf(smallPdf(`BT /F1 10 Tf ${' '.repeat(40_000_000)}`), 1000)
  await textOfPdf(smallPdf('['.repeat(100_000)), 1000).catch(() => '')
  expect(performance.now() - start).toBeLessThan(5_000)
})

test('a picture with clear edges keeps a clear thumbnail wherever it is saved, and leaves nothing behind when deleted', async () => {
  const clearThumb = Buffer.from('RIFF\x04\0\0\0WEBPVP8L', 'latin1')
  const engine = await space.open(
    {
      decodeImage: async () => ({ width: 40, height: 30, thumb: clearThumb, sampleRgba: Uint8Array.of(1, 2, 3, 255) }),
      fetch: async (url) =>
        String(url).endsWith('.png')
          ? new Response(new Uint8Array(fakePng(40, 30)), { headers: { 'content-type': 'image/png' } })
          : new Response('<meta property="og:image" content="/cover.png">', { headers: { 'content-type': 'text/html' } })
    },
    { network: { lookup: async () => ['93.184.216.34'] } }
  )
  const picture = await engine.save({ kind: 'image', bytes: fakePng(40, 30) })
  await engine.addPages(picture.id, [fakePng(40, 30)])
  const preview = await saveFile(engine, 'logo.png', fakePng(40, 30))
  const link = await engine.save({ kind: 'url', url: 'https://shop.example/' })
  await eventually(async () => (await engine.get(link.id))!.thumb !== '')
  const ids = [picture.id, preview.id, link.id]
  const thumbs = [...ids.map((id) => engine.mediaFile('thumb', id)), engine.mediaFile('thumb', picture.id, 1)]
  for (const thumb of thumbs) {
    expect(thumb?.mime).toBe('image/webp')
    expect(readFileSync(thumb!.path)).toEqual(clearThumb)
  }
  await engine.moveToBin(ids)
  await engine.emptyBin()
  expect(readdirSync(join(space.dir, 'thumbs'))).toEqual([])
})
