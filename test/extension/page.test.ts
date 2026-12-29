import { join, resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { build, type Rollup } from 'vite'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import type { ComponentDetails } from '@shared/types'
import type { Rect } from '@shared/capture'
import { cleanComponent } from '../../src/main/engine/component'
import { testBrowser } from './browser.mjs'

vi.setConfig({ testTimeout: 30_000 })

interface FoundPart { id: string; kind: string; name: string; bounds: Rect }

let browser: Browser
let script: string

async function open(options: { deviceScaleFactor?: number; html?: string } = {}): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: options.deviceScaleFactor })
  if (options.html) await page.setContent(options.html)
  else {
    await page.route('**/*.jpg', (route) => route.abort())
    await page.goto(`file://${join(import.meta.dirname, 'feed.html')}`)
  }
  await page.addScriptTag({ content: script })
  return page
}

const partsAt = (page: Page, x: number, y: number) => page.evaluate(([left, top]) => (window as never as { crumbs: { parts(x: number, y: number): FoundPart[] } }).crumbs.parts(left, top), [x, y])
const names = (parts: FoundPart[]) => parts.map(({ name }) => name)
async function middleOf(page: Page, selector: string): Promise<[number, number]> {
  const box = (await page.locator(selector).boundingBox())!
  return [box.x + box.width / 2, box.y + box.height / 2]
}

const differingPixels = (page: Page, one: Buffer, other: Buffer) => page.evaluate(async (pictures) => {
  const [first, second] = await Promise.all(pictures.map(async (base64) => {
    const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
    const pen = new OffscreenCanvas(picture.width, picture.height).getContext('2d')!
    pen.drawImage(picture, 0, 0)
    return pen.getImageData(0, 0, picture.width, picture.height)
  }))
  if (first.width !== second.width || first.height !== second.height) return Infinity
  let count = 0
  for (let at = 0; at < first.data.length; at += 4) if ([0, 1, 2].some((channel) => Math.abs(first.data[at + channel] - second.data[at + channel]) > 24)) count++
  return count
}, [one.toString('base64'), other.toString('base64')])

describe.skipIf(!testBrowser)('reading a page', () => {
  beforeAll(async () => {
    const built = await build({
      configFile: false, logLevel: 'error', resolve: { alias: { '@shared': resolve('src/shared') } },
      build: { write: false, target: 'chrome126', minify: false, rollupOptions: { input: join(import.meta.dirname, 'harness.ts'), output: { format: 'iife' } } }
    }) as Rollup.RollupOutput
    script = built.output[0].code
    browser = await chromium.launch({ executablePath: testBrowser })
  }, 60_000)
  afterAll(() => browser?.close())

  test('from button to page, without the wrapper in between', async () => {
    const page = await open()
    const parts = await partsAt(page, ...(await middleOf(page, '#follow')))
    expect(names(parts)).toEqual(['Button', 'Card', 'Card', 'Section', 'Page'])
    expect(parts.map(({ id }) => id)).toEqual(['follow', 'div', 'card', 'side', 'html'])
    const box = (await page.locator('#follow').boundingBox())!
    expect(parts[0].bounds).toEqual(box)
  })

  test('words are a part only under the words', async () => {
    const page = await open()
    const title = (await page.locator('#title').boundingBox())!
    expect((await partsAt(page, title.x + 20, title.y + 10))[0]).toMatchObject({ id: 'title', kind: 'text' })
    expect((await partsAt(page, title.x + title.width - 10, title.y + 10))[0]).toMatchObject({ id: 'card', kind: 'card' })
  })

  test('a picture under a link that covers it, an icon, a shadow root and a frame are reached', async () => {
    const page = await open()
    expect((await partsAt(page, 100, 100))[0]).toMatchObject({ id: 'photo', kind: 'picture' })
    expect(names(await partsAt(page, ...(await middleOf(page, '#icon')))).slice(0, 2)).toEqual(['Icon', 'Button'])
    expect((await partsAt(page, 470, 330))[0]).toMatchObject({ id: 'pill', kind: 'card', bounds: { x: 400, y: 300, height: 64 } })
    const inFrame = await partsAt(page, 40 + 12 + 20 + 60, 300 + 12 + 20 + 20)
    expect(inFrame[0]).toMatchObject({ id: 'deep', kind: 'button', bounds: { x: 72, y: 332, width: 120, height: 40 } })
    expect(inFrame.at(-1)!.id).toBe('html')
  })

  test('scrolling moves the bounds and the edge of the window cuts them', async () => {
    const page = await open({ deviceScaleFactor: 2 })
    const before = (await partsAt(page, 800, 75)).find(({ id }) => id === 'card')!
    await page.evaluate(() => scrollTo(0, 60))
    const after = (await partsAt(page, 800, 30)).find(({ id }) => id === 'card')!
    expect(after.bounds).toEqual({ ...before.bounds, y: 0, height: before.bounds.height - 10 })
    expect(await partsAt(page, -5, 10)).toEqual([])
  })

  test('a pointer position is answered well within a frame', { retry: 4 }, async () => {
    const page = await open()
    await page.evaluate(() => {
      let deep = document.querySelector('#wrapper')!
      for (let level = 0; level < 60; level++) deep = deep.appendChild(document.createElement('div'))
      for (let count = 0; count < 5000; count++) document.querySelector('main')!.append(document.createElement('p'))
    })
    const [x, y] = await middleOf(page, '#follow')
    expect(await page.evaluate(([left, top]) => (window as never as { crumbs: { timeOf(x: number, y: number): number } }).crumbs.timeOf(left, top), [x, y])).toBeLessThan(8)
  })

  const component = (page: Page, selector: string) => page.evaluate((wanted) => (window as never as { crumbs: { component(selector: string): ComponentDetails } }).crumbs.component(wanted), selector)

  test('a component keeps its resolved look and nothing that runs or is private', async () => {
    const page = await open()
    const { name, html, css, fonts, spacing } = await component(page, '#card')
    expect(name).toBe('Card from Perch')
    const root = css.split('}')[0]
    for (const line of ['background: #15181b;', 'color: #e7e9ea;', 'font: 400 15px/22px Inter, sans-serif;', 'border-radius: 16px;', 'padding: 16px;', 'gap: 16px;']) expect(root).toContain(line)
    expect(css).not.toContain('var(')
    expect(css).toContain('content: "new"')
    expect(html).not.toMatch(/script|onclick|javascript:|my password|<b>\b/)
    expect(html).toContain('Bad &lt;b&gt;')
    expect(fonts).toContainEqual({ family: 'Inter', weight: 'Extrabold', sizePx: 19 })
    expect(spacing).toEqual([{ label: 'Padding', value: '16px' }, { label: 'Gap', value: '16px' }, { label: 'Radius', value: '16px' }])
  })

  test('the saved html and css, cleaned by the library, draw the same thing', async () => {
    const page = await open()
    await page.addStyleTag({ content: '#secret, #bad { display: none }' })
    const wanted = await page.locator('#card').screenshot()
    const { html, css } = cleanComponent(await component(page, '#card'))
    const copy = await open({ html: `<body style="margin:0;background:#0d0f12"><style>${css}</style>${html}</body>` })
    const drawn = await copy.locator('.card').first().screenshot()
    expect(await differingPixels(copy, wanted, drawn)).toBe(0)
  })

  test('an icon keeps its own drawing with the colour it had', async () => {
    const page = await open()
    const svg = await page.evaluate(() => (window as never as { crumbs: { svg(selector: string): string } }).crumbs.svg('#icon'))
    expect(svg).toContain('width="24" height="24"')
    expect(svg).toContain('viewBox="0 0 24 24"')
    expect(svg).toContain('M12 2l3 7h7')
    expect(svg).toContain('fill="#ff8800"')
  })

  test('the largest file of a picture is chosen', async () => {
    const page = await open()
    expect(await page.evaluate(() => (window as never as { crumbs: { picture(selector: string): string } }).crumbs.picture('#photo'))).toMatch(/\/large\.jpg$/)
  })
})
