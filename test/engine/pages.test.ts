import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { DecodedImage, Engine } from '../../src/main/engine/contract'
import type { EngineInternals } from '../../src/main/engine/engine'
import { isPublicAddress } from '../../src/main/engine/page/address'
import { parseHtml } from '../../src/main/engine/page/html'
import { eventually, fakeAi, fakePng, settled, testSpace, type TestSpace } from './helpers'

let space: TestSpace
beforeEach(() => {
  vi.stubEnv('MAGPIE_AI_KEY', '')
  space = testSpace()
})
afterEach(async () => {
  await space.cleanUp()
  vi.unstubAllEnvs()
})

const html =
  (head: string, body = '') =>
  () =>
    new Response(`<html><head>${head}</head><body>${body}</body></html>`, { headers: { 'content-type': 'text/html' } })
const redirect = (location: string) => () => new Response(null, { status: 302, headers: { location } })
const picture = (bytes: Uint8Array) => () =>
  new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/png' } })

function web(site: Record<string, () => Response>): { fetch: typeof fetch; asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    async fetch(url) {
      asked.push(String(url))
      return site[String(url)]?.() ?? new Response('', { status: 404 })
    }
  }
}

const publicDns: EngineInternals = { network: { lookup: async () => ['93.184.216.34'] } }

async function untilSteady(engine: Engine, id: string): Promise<void> {
  let before = ''
  await eventually(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40))
    const now = JSON.stringify(await engine.get(id))
    const isSteady = now === before
    before = now
    return isSteady
  })
}

test('a link is stored at once and then gains its title, picture, text and board shape', async () => {
  const { fetch, asked } = web({
    'https://example.com/chair': html(
      `<title>Fallback</title><meta content="Tom &amp; Co&#39;s chair" property="og:title">
       <meta property='og:image' content='/chair.png'><meta property="og:site_name" content="Chair Shop">`,
      `<nav>Menu</nav><script>var hidden = "<p>nope</p>"</script><p>Bent <b>ply</b>wood.</p>`
    ),
    'https://example.com/chair.png': picture(fakePng(200, 400))
  })
  const engine = await space.open({ fetch }, publicDns)
  const board = await engine.createBoard('Seats')
  const saved = await engine.save({
    kind: 'text',
    text: ' https://example.com/chair ',
    note: 'nice legs',
    boardId: board.id
  })
  expect(saved).toMatchObject({ type: 'link', title: 'example.com', source: 'example.com', image: '', note: 'nice legs' })

  await eventually(async () => (await engine.get(saved.id))!.image !== '')
  const read = (await engine.get(saved.id))!
  expect(read).toMatchObject({ type: 'link', title: "Tom & Co's chair", source: 'Chair Shop', width: 200, height: 400 })
  expect(read.readableText).toBe('Bent plywood.')
  expect((await engine.board(board.id))!.placements[0]).toMatchObject({ w: 240, h: 480 })
  expect(asked).toHaveLength(2)
})

test('a link straight to a picture becomes a picture', async () => {
  const { fetch } = web({ 'https://example.com/red-door.png': picture(fakePng(20, 10)) })
  const engine = await space.open({ fetch }, publicDns)
  const { id } = await engine.save({ kind: 'url', url: 'https://example.com/red-door.png' })
  await eventually(async () => (await engine.get(id))!.type === 'image')
  expect(await engine.get(id)).toMatchObject({ title: 'red door', width: 20, url: 'https://example.com/red-door.png' })
})

test('music links gain an artist and artwork while other videos stay links', async () => {
  const oembed = (title: string, author_name: string) => () =>
    Response.json({ title, author_name, thumbnail_url: 'https://img.example/art.png' })
  const youtubeOembed = 'https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D'
  const { fetch } = web({
    'https://open.spotify.com/track/1': html('<meta name="music:musician_description" content="Massive Attack">'),
    'https://open.spotify.com/oembed?url=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F1': oembed('Teardrop', ''),
    'https://www.youtube.com/watch?v=song': html('<meta itemprop="genre" content="Music">'),
    [`${youtubeOembed}song`]: oembed('Angel', 'Massive Attack - Topic'),
    'https://www.youtube.com/watch?v=talk': html('<meta itemprop="genre" content="Education">'),
    [`${youtubeOembed}talk`]: oembed('A talk', 'Someone'),
    'https://img.example/art.png': picture(fakePng(30, 30))
  })
  const engine = await space.open({ fetch }, publicDns)
  const read = async (url: string) => {
    const { id } = await engine.save({ kind: 'url', url })
    await eventually(async () => (await engine.get(id))!.image !== '')
    return engine.get(id)
  }
  expect(await read('https://open.spotify.com/track/1')).toMatchObject({
    type: 'music',
    title: 'Teardrop',
    artist: 'Massive Attack',
    source: 'Spotify'
  })
  expect(await read('https://www.youtube.com/watch?v=song')).toMatchObject({
    type: 'music',
    title: 'Angel',
    artist: 'Massive Attack'
  })
  expect(await read('https://www.youtube.com/watch?v=talk')).toMatchObject({ type: 'link', title: 'A talk', artist: '' })
})

test('a page that is briefly unreachable is read again instead of losing its artist', async () => {
  let tries = 0
  const { fetch } = web({
    'https://soundcloud.com/a/b': () =>
      ++tries === 1 ? new Response('', { status: 503 }) : html('<meta property="og:description" content="Live set">')(),
    'https://soundcloud.com/oembed?format=json&url=https%3A%2F%2Fsoundcloud.com%2Fa%2Fb': () =>
      Response.json({ title: 'Dawn by Ana', author_name: 'Ana' })
  })
  const engine = await space.open({ fetch }, publicDns)
  const { id } = await engine.save({ kind: 'url', url: 'https://soundcloud.com/a/b' })
  await eventually(async () => (await engine.get(id))!.type === 'music')
  expect(await engine.get(id)).toMatchObject({ title: 'Dawn', artist: 'Ana', readableText: 'Live set' })
})

test('saved music keeps its own title and artist when artwork and AI arrive', async () => {
  vi.stubEnv('MAGPIE_AI_KEY', 'test-key')
  const site = web({ 'https://img.example/art.png': picture(fakePng(30, 30)) })
  const ai = fakeAi()
  const engine = await space.open(
    { fetch: (url, init) => (init?.method === 'POST' ? ai.fetch(url, init) : site.fetch(url, init)) },
    publicDns
  )
  const { id } = await engine.save({
    kind: 'music',
    title: 'Roads',
    artist: 'Portishead',
    artworkUrl: 'https://img.example/art.png'
  })
  expect(await settled(engine, id)).toMatchObject({
    type: 'music',
    title: 'Roads',
    artist: 'Portishead',
    width: 30,
    tags: ['interior', 'calm', 'workspace']
  })
  expect(ai.chats).toHaveLength(1)
})

test('a link whose preview was cut short by quitting is read again at the next start', async () => {
  const { fetch } = web({
    'https://example.com/chair': html('<title>Chair</title><meta property="og:image" content="/chair.png">'),
    'https://example.com/chair.png': picture(fakePng(200, 400))
  })
  const decoding = Promise.withResolvers<void>()
  const quitting = Promise.withResolvers<DecodedImage>()
  const decodeUntilQuit = () => {
    decoding.resolve()
    return quitting.promise
  }
  const first = await space.open({ fetch, decodeImage: decodeUntilQuit }, publicDns)
  const { id } = await first.save({ kind: 'url', url: 'https://example.com/chair' })
  await decoding.promise
  const closing = first.close()
  quitting.reject(new Error('quitting'))
  await closing

  const second = await space.open({ fetch }, publicDns)
  await eventually(async () => (await second.get(id))!.image !== '')
  expect(await second.get(id)).toMatchObject({ title: 'Chair', width: 200 })
})

test('a preview picture that is too large leaves the link without it', async () => {
  const { fetch } = web({
    'https://example.com/chair': html('<title>Chair</title><meta property="og:image" content="/chair.png">'),
    'https://example.com/chair.png': picture(fakePng(200, 400))
  })
  const decodeImage = () => Promise.reject(new Error('This picture is too large.'))
  const engine = await space.open({ fetch, decodeImage }, publicDns)
  const { id } = await engine.save({ kind: 'url', url: 'https://example.com/chair' })
  await eventually(async () => (await engine.get(id))!.title === 'Chair')
  expect(await engine.get(id)).toMatchObject({ type: 'link', image: '' })
})

test('AI keeps the name a page gives itself but replaces a bare site name', async () => {
  vi.stubEnv('MAGPIE_AI_KEY', 'test-key')
  const site = web({
    'https://example.com/named': html('<title>Bent plywood</title>'),
    'https://www.instagram.com/p/1': html('<title>Instagram</title>')
  })
  const ai = fakeAi()
  const engine = await space.open(
    { fetch: (url, init) => (init?.method === 'POST' ? ai.fetch(url, init) : site.fetch(url, init)) },
    publicDns
  )
  const named = await engine.save({ kind: 'url', url: 'https://example.com/named' })
  const unnamed = await engine.save({ kind: 'url', url: 'https://www.instagram.com/p/1' })
  expect(await settled(engine, named.id)).toMatchObject({ title: 'Bent plywood', tags: ['interior', 'calm', 'workspace'] })
  expect(await settled(engine, unnamed.id)).toMatchObject({ title: 'Quiet corner' })
})

test('private addresses are never contacted, directly, through DNS or through a redirect', async () => {
  const secret = html('<title>secret</title>')
  const { fetch, asked } = web({
    'https://hop.example/': redirect('https://hop.example/two'),
    'https://hop.example/two': redirect('http://169.254.169.254/latest/meta-data'),
    'https://sneaky.example/': redirect('https://intranet.example/'),
    'http://169.254.169.254/latest/meta-data': secret,
    'https://intranet.example/': secret,
    'http://127.0.0.1:8080/': secret
  })
  const lookup = async (host: string) =>
    host === 'intranet.example' ? ['93.184.216.34', '10.0.0.5'] : ['93.184.216.34']
  const engine = await space.open({ fetch }, { network: { lookup } })
  for (const url of [
    'https://hop.example/',
    'https://sneaky.example/',
    'http://127.0.0.1:8080/',
    'https://intranet.example/'
  ]) {
    const { id, title } = await engine.save({ kind: 'url', url })
    await untilSteady(engine, id)
    expect((await engine.get(id))!.title).toBe(title)
  }
  expect(asked).toEqual(['https://hop.example/', 'https://hop.example/two', 'https://sneaky.example/'])
})

test('endless redirects stop after five', async () => {
  const { fetch, asked } = web({ 'https://loop.example/': redirect('https://loop.example/') })
  const engine = await space.open({ fetch }, publicDns)
  const { id } = await engine.save({ kind: 'url', url: 'https://loop.example/' })
  await untilSteady(engine, id)
  expect(asked).toHaveLength(6)
})

test.each(['file:///etc/passwd', 'javascript:alert(1)', 'example.com', 'https://'])(
  'the address %s is refused',
  async (url) => {
    const engine = await space.open()
    await expect(engine.save({ kind: 'url', url })).rejects.toThrow('Only web links')
  }
)

test.each([
  ['8.8.8.8', true],
  ['2606:4700::1111', true],
  ['127.0.0.1', false],
  ['10.1.2.3', false],
  ['172.31.0.1', false],
  ['192.168.1.1', false],
  ['169.254.169.254', false],
  ['100.64.0.1', false],
  ['0.0.0.0', false],
  ['::1', false],
  ['::', false],
  ['fe80::1', false],
  ['fd00::1', false],
  ['::ffff:10.0.0.1', false],
  ['64:ff9b::a00:1', false],
  ['64:ff9b::7f00:1', false],
  ['64:ff9b::1', false],
  ['64:ff9b::', false],
  ['64:ff9b::192.168.0.1', false],
  ['64:ff9b::808:808', true],
  ['64:ff9b::8.8.8.8', true],
  ['64:ff9b:1::808:808', false],
  ['2002:7f00:1::', false],
  ['nonsense', false]
])('address %s is public: %s', (address, expected) => {
  expect(isPublicAddress(address)).toBe(expected)
})

test('hostile markup is read in reasonable time', () => {
  const size = 1_000_000
  const started = performance.now()
  for (const piece of ['<', '<a ="', '<meta ', '<script>', '<!--', '<title', `<a x="<b y='>`, 'a=', '&#', 'a']) {
    parseHtml(piece.repeat(size / piece.length))
    parseHtml(`<meta ${piece.repeat(size / piece.length)}>`)
  }
  expect(performance.now() - started).toBeLessThan(5000)
})
