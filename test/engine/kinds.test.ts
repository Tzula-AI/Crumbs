import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { inflateSync } from 'node:zlib'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ComponentDetails, SaveInput } from '@shared/types'
import { cleanCss, cleanMarkup } from '../../src/main/engine/component'
import { droppedFileType, mimeSafeToServe, recordingType } from '../../src/main/engine/filetypes'
import { decodeFakePng, exampleAi, fakeAi, fakePng, settled, testSpace, titles, type TestSpace } from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('CRUMBS_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0))
const webm = ascii('\x1a\x45\xdf\xa3\x01\x00\x00\x00webm')
const mp4 = ascii('\x00\x00\x00\x18ftypisom')
const mp3 = ascii('ID3\x04')
const button: ComponentDetails = {
  name: 'Primary button',
  html: '<button class="go">Buy</button>',
  css: '.go { color: red }',
  fonts: [{ family: 'Söhne', weight: '500', sizePx: 15 }],
  spacing: [{ label: 'padding', value: '8px 16px' }],
  svg: ''
}
const video = {
  kind: 'video', bytes: webm, mime: 'video/webm;codecs=vp9', poster: fakePng(1920, 1080, [[250, 10, 10]]), durationMs: 4200.4,
  width: 640, height: 360
} as const satisfies SaveInput

const mediaFiles = () => readdirSync(join(space.dir, 'media'))

test('a video keeps its original bytes and shows its poster', async () => {
  const engine = await space.open()
  const saved = await engine.save(video)
  expect(saved).toMatchObject({
    type: 'video',
    title: 'Video',
    image: `media://item/${saved.id}`,
    thumb: `media://thumb/${saved.id}`,
    media: `media://media/${saved.id}`,
    mime: 'video/webm',
    sizeBytes: webm.length,
    durationMs: 4200,
    width: 640,
    height: 360
  })
  expect(saved.colorsByDominance).toHaveLength(1)
  const file = engine.mediaFile('media', saved.id)!
  expect(file).toMatchObject({ mime: 'video/webm', path: expect.stringMatching(/\.webm$/) })
  expect(new Uint8Array(readFileSync(file.path))).toEqual(webm)
  expect(engine.mediaFile('item', saved.id)!.mime).toBe('image/png')
})

test('a video is kept even when its poster can not be read', async () => {
  const engine = await space.open()
  const saved = await engine.save({ ...video, poster: new Uint8Array() })
  expect(saved).toMatchObject({ type: 'video', image: '', thumb: '', media: `media://media/${saved.id}` })
})

test('a sound keeps a bounded waveform and has no picture', async () => {
  const engine = await space.open()
  const waveform = [0.2, 7, -1, Number.NaN, ...Array.from({ length: 2000 }, () => 0.5)]
  const saved = await engine.save({ kind: 'sound', bytes: webm, mime: 'audio/webm', durationMs: 900, waveform, note: 'Rain' })
  expect(saved).toMatchObject({ type: 'sound', title: 'Rain', mime: 'audio/webm', durationMs: 900, image: '' })
  expect(saved.waveform.slice(0, 4)).toEqual([0.2, 1, 0, 0])
  expect(saved.waveform).toHaveLength(1000)
  expect(engine.mediaFile('item', saved.id)).toBeNull()
  expect(engine.mediaFile('media', saved.id)!.path).toMatch(/\.weba$/)
})

test.each([
  ['video', webm, '', { ext: 'webm', mime: 'video/webm' }],
  ['video', mp4, 'video/webm', { ext: 'mp4', mime: 'video/mp4' }],
  ['video', ascii('\0\0\0\x14ftypqt  '), '', { ext: 'mov', mime: 'video/quicktime' }],
  ['sound', mp3, '', { ext: 'mp3', mime: 'audio/mpeg' }],
  ['sound', ascii('RIFF\0\0\0\0WAVE'), '', { ext: 'wav', mime: 'audio/wav' }],
  ['sound', ascii('OggS'), 'audio/ogg; codecs=opus', { ext: 'ogg', mime: 'audio/ogg' }],
  ['sound', ascii('????'), 'audio/mpeg', { ext: 'mp3', mime: 'audio/mpeg' }]
] as const)('a %s is named after what its bytes are', (kind, bytes, claimed, expected) => {
  expect(recordingType(kind, bytes, claimed)).toEqual(expected)
})

test('something that is not a recording is refused as one', () => {
  expect(() => recordingType('video', ascii('<html>'), 'text/html')).toThrow('This kind of video can not be saved.')
  expect(() => recordingType('sound', ascii('<html>'), 'video/mp4')).toThrow('This kind of sound can not be saved.')
})

test.each([
  ['Report.PDF', '', { ext: 'pdf', mime: 'application/pdf' }],
  ['Inter.woff2', 'application/x-font', { ext: 'woff2', mime: 'font/woff2' }],
  ['bundle.zip', '', { ext: 'zip', mime: 'application/zip' }],
  ['poster.fig', 'application/x-figma', { ext: 'fig', mime: 'application/x-figma' }],
  ['Makefile', '', { ext: 'bin', mime: 'application/octet-stream' }],
  ['.hidden', 'not a mime', { ext: 'bin', mime: 'application/octet-stream' }],
  ['odd.a/b', '', { ext: 'bin', mime: 'application/octet-stream' }]
])('the dropped file %s gets a fitting extension and type', (name, claimed, expected) => {
  expect(droppedFileType(name, claimed)).toEqual(expected)
})

test('files that could run something are never served as such', async () => {
  const engine = await space.open()
  for (const [name, claimed] of [['a.svg', ''], ['a.html', ''], ['a.htm', ''], ['a.xhtml', 'application/xhtml+xml'], ['a.js', ''], ['a', 'text/html']]) {
    const { id } = await engine.save({ kind: 'file', bytes: ascii('<svg onload="x()"/>'), name, mime: claimed })
    expect(engine.mediaFile('media', id)!.mime).toBe('application/octet-stream')
  }
  expect(mimeSafeToServe('application/pdf')).toBe('application/pdf')
})

test('unknown files are kept whole, without a path in their name and without a preview', async () => {
  const engine = await space.open()
  const bytes = ascii('anything')
  const saved = await engine.save({ kind: 'file', bytes, name: '../../etc/notes.partial', mime: '' })
  expect(saved).toMatchObject({ type: 'file', title: 'notes.partial', fileName: 'notes.partial', image: '', sizeBytes: 8 })
  await engine.close()
  const reopened = await space.open()
  expect(new Uint8Array(readFileSync(reopened.mediaFile('media', saved.id)!.path))).toEqual(bytes)
})

test('a dropped svg gets a picture when one can be made, and is kept without one otherwise', async () => {
  const svg = ascii('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>')
  const decodeImage = vi.fn(async () => decodeFakePng(fakePng(64, 32, [[10, 200, 10]])))
  const engine = await space.open({ decodeImage })
  const drawn = await engine.save({ kind: 'file', bytes: svg, name: 'leaf.svg', mime: 'image/svg+xml' })
  expect(drawn).toMatchObject({ type: 'file', width: 64, height: 32, mime: 'image/svg+xml' })
  expect(engine.mediaFile('item', drawn.id)!.mime).toBe('image/jpeg')

  decodeImage.mockRejectedValue(new Error('This picture could not be opened.'))
  expect(await engine.save({ kind: 'file', bytes: svg, name: 'leaf.svg', mime: '' })).toMatchObject({ image: '', fileName: 'leaf.svg' })
})

test('files up to 500 MB are accepted and larger ones are refused plainly', async () => {
  const engine = await space.open()
  const tooLarge = new Uint8Array(500 * 1024 * 1024 + 1)
  await expect(engine.save({ kind: 'file', bytes: tooLarge, name: 'a.zip', mime: '' })).rejects.toThrow('larger than 500 MB')
  await expect(engine.save({ ...video, bytes: tooLarge })).rejects.toThrow('larger than 500 MB')
  expect(mediaFiles()).toEqual([])
})

test('colours become a swatch picture with their values as title and their names searchable', async () => {
  const engine = await space.open()
  const saved = await engine.save({ kind: 'colour', colors: ['#000080', '#FFBF00', '#000080'] })
  expect(saved).toMatchObject({ type: 'colour', title: '#000080, #FFBF00', colorsByDominance: ['#000080', '#ffbf00'] })
  expect(saved.width).toBeGreaterThan(0)
  const png = readFileSync(engine.mediaFile('item', saved.id)!.path)
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  const rows = inflateSync(png.subarray(png.indexOf('IDAT') + 4, png.indexOf('IEND') - 8))
  expect([rows[1], rows[saved.width]]).toEqual([0, 1])
  expect(engine.mediaFile('thumb', saved.id)).toMatchObject({ mime: 'image/png' })
  expect(existsSync(engine.mediaFile('thumb', saved.id)!.path)).toBe(true)

  expect(await titles(engine.query({ text: 'navy' }))).toEqual([saved.title])
  expect(await titles(engine.query({ text: 'ffbf00' }))).toEqual([saved.title])
  expect(await titles(engine.query({ nearColor: '#000080' }))).toEqual([saved.title])
  await expect(engine.save({ kind: 'colour', colors: [] })).rejects.toThrow('could not be read')
  await expect(engine.save({ kind: 'colour', colors: ['#12' as '#12'] })).rejects.toThrow('could not be read')
})

test('a component keeps its details and is found by its name and fonts', async () => {
  const engine = await space.open()
  const saved = await engine.save({ kind: 'component', bytes: fakePng(120, 40), component: button, title: 'Checkout' })
  expect(saved).toMatchObject({ type: 'component', title: 'Checkout', component: button })
  expect(await titles(engine.query({ text: 'primary button' }))).toEqual(['Checkout'])
  expect(await titles(engine.query({ text: 'sohne' }))).toEqual(['Checkout'])
  expect((await engine.query({ type: 'component' })).total).toBe(1)
})

test.each([
  ['<p onclick="x()" CLASS="a">Hi</p>', '<p CLASS="a">Hi</p>'],
  ['a<script>x()</script>b<SCRIPT src=x></SCRIPT >c', 'abc'],
  ['<iframe src="https://x.example"><p>in</p></iframe>after', 'after'],
  ['<a href="javascript:x()">a</a><a href="java&#115;cript&colon;x()">b</a>', '<a>a</a><a>b</a>'],
  ['<a href=" https://ok.example">x</a><a href="https://ok.example/?a=1&amp;b=2">y</a>', '<a>x</a><a href="https://ok.example/?a=1&amp;b=2">y</a>'],
  ['<img src=x onerror=x()><img src="data:text/html,x"><img src="https://i.example/a.png">', '<img><img><img src="https://i.example/a.png">'],
  ['<input type="text" value="my card" placeholder="Card"><input type=hidden value=t>', '<input type="text" placeholder="Card">'],
  ['<textarea rows=2>my secret</textarea><option value="1" selected>One</option>', '<textarea></textarea><option>One</option>'],
  ['<form action="https://x.example"><my-card>t</my-card></form>', '<div><span>t</span></div>'],
  ['<svg viewBox="0 0 1 1"><animate onbegin=x() /><use href="https://x.example#a"/><use href="#a"/></svg>', '<svg viewBox="0 0 1 1"><use/><use href="#a"/></svg>'],
  ['<svg><foreignObject><img src=x onerror=x()></foreignObject><title><img onerror=x()></title></svg>', '<svg></svg>'],
  ['<p title="a&quot; onclick=&quot;x()">t</p>', '<p title="a&quot; onclick=&quot;x()">t</p>'],
  ['1 < 2 <b/onmouseover=x()>c</b><!-- <script> --><img src="https://a.example/"onerror="x()">', '1 &lt; 2 <b>c</b><img src="https://a.example/">'],
  ['ok<script>never closed', 'ok'],
  ['ok<p title="never closed', 'ok<p>']
])('markup %j is cleaned', (markup, expected) => {
  expect(cleanMarkup(markup)).toBe(expected)
  expect(cleanMarkup(expected)).toBe(expected)
})

test('css can not leave its style element or import other sheets', () => {
  expect(cleanCss('a{}</style><script>x()</script>')).not.toContain('</')
  expect(cleanCss('/**/@import url(https://x.example); @\\69mport "x"; a { color: red }')).toMatch(/^\s*a \{ color: red \}$/)
  expect(cleanCss('@media (width > 1px) { a { background: url(https://x.example/a@2x.png) } }')).toContain('a@2x.png')
})

test('a component is named by its own words, not by the page it was on', async () => {
  const engine = await space.open()
  const component = { ...button, html: '<a class="buy">Buy&nbsp;now <span>today</span></a>' }
  const saved = await engine.save({ kind: 'component', bytes: fakePng(120, 40), component, pageTitle: 'Fern & Oak - furniture' })
  expect(saved.title).toBe('Buy now today')
  const wordless = await engine.save({ kind: 'component', bytes: fakePng(120, 40), component: { ...button, html: '<svg></svg>' }, pageTitle: 'Fern & Oak - furniture' })
  expect(wordless.title).toBe(button.name)
})

test('markup is cleaned before it is stored', async () => {
  const engine = await space.open()
  const component = { ...button, html: '<b onclick="x()">Buy</b>', svg: '<svg onload="x()"></svg>' }
  const saved = await engine.save({ kind: 'component', bytes: fakePng(10, 10), component })
  expect(saved.component).toMatchObject({ html: '<b>Buy</b>', svg: '<svg></svg>' })
})

test('hostile markup is cleaned in reasonable time', () => {
  const started = performance.now()
  for (const piece of ['<a ', '<', '<!--', '<p a="', '</', '<script>', '<b a=b ']) cleanMarkup(piece.repeat(100_000))
  expect(performance.now() - started).toBeLessThan(2000)
})

test('more pictures become pages in order, survive a restart and leave with their item', async () => {
  const engine = await space.open()
  const { id } = await engine.save({ kind: 'image', bytes: fakePng(100, 50) })
  await engine.addPages(id, [fakePng(200, 60)])
  const item = await engine.addPages(id, [fakePng(300, 70), fakePng(400, 80)])
  expect(item.pages.map(({ width }) => width)).toEqual([200, 300, 400])
  expect(item.pages[1]).toEqual({ image: `media://item/${id}?page=2`, thumb: `media://thumb/${id}?page=2`, width: 300, height: 70 })
  expect(item).toMatchObject({ width: 100, image: `media://item/${id}` })
  await engine.close()

  const second = await space.open()
  expect(await second.get(id)).toEqual(item)
  expect(new Uint8Array(readFileSync(second.mediaFile('item', id, 2)!.path))).toEqual(fakePng(300, 70))
  expect(existsSync(second.mediaFile('thumb', id, 3)!.path)).toBe(true)
  for (const page of [4, -1, 0.5, Number.NaN]) expect(second.mediaFile('item', id, page)).toBeNull()
  await second.moveToBin([id])
  await second.deleteForever([id])
  expect([...mediaFiles(), ...readdirSync(join(space.dir, 'thumbs'))]).toEqual([])
})

test('when one of several pages can not be read, none are added', async () => {
  const engine = await space.open()
  const { id } = await engine.save({ kind: 'image', bytes: fakePng(100, 50) })
  const before = mediaFiles()
  await expect(engine.addPages(id, [fakePng(10, 10), ascii('no')])).rejects.toThrow('Only PNG')
  expect((await engine.get(id))!.pages).toEqual([])
  expect(mediaFiles()).toEqual(before)
  const note = await engine.save({ kind: 'text', text: 'No picture' })
  await expect(engine.addPages(note.id, [fakePng(10, 10)])).rejects.toThrow('something with a picture')
})

test('original files are removed with their item and when the library can not store it', async () => {
  const engine = await space.open()
  const kept = await engine.save(video)
  const deleted = await engine.save({ kind: 'file', bytes: ascii('zip'), name: 'a.zip', mime: '' })
  await expect(engine.deleteForever([deleted.id])).rejects.toThrow('Move this to the bin first.')
  await engine.moveToBin([deleted.id])
  await engine.emptyBin()
  expect(mediaFiles().sort()).toEqual([`${kept.id}.original.webm`, `${kept.id}.png`])

  const outside = new DatabaseSync(join(space.dir, 'crumbs.db'))
  outside.exec(`CREATE TRIGGER refuse BEFORE INSERT ON items BEGIN SELECT RAISE(ABORT, 'full'); END`)
  outside.close()
  await expect(engine.save(video)).rejects.toThrow()
  expect(mediaFiles()).toHaveLength(2)
  expect(readdirSync(join(space.dir, 'thumbs'))).toEqual([`${kept.id}.jpg`])
})

test('stray originals and pages are swept at start while used ones stay', async () => {
  const engine = await space.open()
  const { id } = await engine.save(video)
  await engine.addPages(id, [fakePng(10, 10)])
  await engine.close()
  const used = mediaFiles().sort()
  for (const stray of [`${id}.original.mp4`, `${crypto.randomUUID()}.original.zip`, `${id}.${crypto.randomUUID()}.png`]) {
    writeFileSync(join(space.dir, 'media', stray), 'stray')
  }
  await space.open()
  expect(mediaFiles().sort()).toEqual(used)
})

test('storage counts every file and only items outside the bin', async () => {
  const engine = await space.open()
  const before = await engine.storage()
  await engine.save({ kind: 'file', bytes: new Uint8Array(3_000_000), name: 'big.bin', mime: '' })
  const { id } = await engine.save({ kind: 'text', text: 'Binned' })
  await engine.moveToBin([id])
  const after = await engine.storage()
  expect(after).toMatchObject({ items: 1, dir: space.dir })
  expect(after.bytes - before.bytes).toBeGreaterThanOrEqual(3_000_000)
})

test('AI hears about new kinds only what it can use', async () => {
  const ai = fakeAi()
  const engine = await space.open({ fetch: ai.fetch, privateAi: exampleAi })
  const about = async (input: SaveInput) => {
    const asked = ai.chats.length
    const item = await settled(engine, (await engine.save(input)).id)
    const parts = ai.chats[asked].content as { type: string; text?: string; image_url?: { url: string } }[]
    return { item, text: parts.at(-1)!.text!, picture: parts.find(({ type }) => type === 'image_url')?.image_url!.url }
  }
  expect((await about(video)).picture).toMatch(/^data:image\/png;base64,/)

  const sound = await about({ kind: 'sound', bytes: mp3, mime: 'audio/mpeg', durationMs: 2000, waveform: [0.123], note: 'Rain' })
  expect(sound.picture).toBeUndefined()
  expect(sound.text).toContain('Rain')
  expect(sound.text).toContain('"seconds":2')
  expect(sound.text).not.toContain('0.123')
  expect(sound.item.title).toBe('Quiet corner')

  const component = await about({ kind: 'component', bytes: fakePng(10, 10), component: button })
  expect(component.picture).toBeDefined()
  expect(component.text).toContain('Söhne')
  expect(component.text).toContain('color: red')

  const file = await about({ kind: 'file', bytes: ascii('private text'), name: 'invoice.docx', mime: '' })
  expect(file.text).toContain('invoice.docx')
  expect(file.text).not.toContain('private text')
  expect(file.item.title).toBe('invoice.docx')
})
