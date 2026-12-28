#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { CARRY_BRAND_MARKS, LIBRARY_PAGE } from './staging.mjs'

const FPS = 30
const GIF_FPS = 12
const GIF_WIDTH = 960
const SIZE = { width: 1200, height: 675 }
const SHARPNESS = 1.6
const FIRST_PORT = 5299
const BANNER = { width: 1280, height: 420 }
const STILL = { width: 1280, height: 800 }
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript' }

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')
const docs = join(repo, 'docs')
const renderer = resolve(process.env.CRUMBS_RENDERER ?? join(repo, 'src/renderer'))
const { values: asked } = parseArgs({ options: { from: { type: 'string', default: '0' }, to: { type: 'string' }, sheet: { type: 'string' }, banner: { type: 'boolean', default: false } } })

const filmFiles = {
  name: 'crumbs-film',
  configureServer(server) {
    server.middlewares.use((request, response, proceed) => {
      const [path] = request.url.split('?')
      if (!path.startsWith('/film/')) return proceed()
      const file = join(here, path.slice('/film/'.length))
      response.setHeader('Content-Type', TYPES[extname(file)])
      response.end(readFileSync(file, 'utf8').replaceAll('{{modules}}', join(repo, 'node_modules')))
    })
  }
}

const stepAnimations = (ms) => {
  const seen = (window.filmSeen ??= new WeakSet())
  const pages = [document, ...[...document.querySelectorAll('iframe')].map((frame) => frame.contentDocument)]
  for (const animation of pages.flatMap((page) => page.getAnimations())) {
    if (!seen.has(animation)) {
      seen.add(animation)
      animation.pause()
      animation.currentTime = 0
      continue
    }
    const after = Number(animation.currentTime) + ms
    if (after >= animation.effect.getComputedTiming().endTime) animation.finish()
    else animation.currentTime = after
  }
}

async function stills(browser, theme) {
  const page = await browser.newPage({ viewport: STILL, deviceScaleFactor: 1.5, colorScheme: theme })
  await page.goto(`${address.slice(0, -1)}${LIBRARY_PAGE}&theme=${theme}`)
  await page.locator('[data-index]').first().waitFor()
  await page.evaluate((ids) => window.crumbs.moveToBin(ids), CARRY_BRAND_MARKS)
  await page.waitForTimeout(800)
  await page.screenshot({ path: join(docs, `library-${theme}.png`) })
  await page.locator('[data-board]', { hasText: 'Office refresh' }).click()
  await page.locator('[data-piece]').first().waitFor()
  await page.waitForTimeout(1200)
  await page.screenshot({ path: join(docs, `board-${theme}.png`) })
  await page.close()
}

async function banner(browser, theme) {
  const page = await browser.newPage({ viewport: BANNER, deviceScaleFactor: 2, colorScheme: theme })
  await page.goto(`${address}film/banner.html?theme=${theme}&page=${encodeURIComponent(LIBRARY_PAGE)}`)
  const library = page.frames()[1] ?? (await page.waitForEvent('frameattached'))
  await library.locator('[data-index]').first().waitFor()
  await library.evaluate((ids) => window.crumbs.moveToBin(ids), CARRY_BRAND_MARKS)
  await library.addStyleTag({ content: `html, body, #root, #root * { --background: ${theme === 'dark' ? '#121214' : '#f4f4f3'} } [data-index] ~ [role="status"] { visibility: hidden }` })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: join(docs, `banner-${theme}.png`), omitBackground: true })
  await page.close()
}

async function shoot(folder) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined })
  if (!asked.sheet) for (const theme of ['light', 'dark']) await banner(browser, theme)
  if (asked.banner) return browser.close()
  if (!asked.sheet) for (const theme of ['light', 'dark']) await stills(browser, theme)
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: SHARPNESS, colorScheme: 'dark' })
  await context.addInitScript(() => {
    if (location.pathname === '/capture.html') window.crumbs = parent.filmCrumbs()
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => { throw error })
  await page.exposeFunction('filmPicture', async () => {
    const setShown = (value) => page.evaluate((visibility) => { document.getElementById('overlay').style.visibility = visibility }, value)
    await setShown('hidden')
    const picture = await page.screenshot({ clip: { x: 0, y: 0, width: SIZE.width, height: 607 } })
    await setShown('')
    return `data:image/png;base64,${picture.toString('base64')}`
  })
  await page.clock.install()
  await page.goto(`${address}film/film.html`)
  for (let waited = 0; !(await page.evaluate(() => !!window.film)); waited++) {
    if (waited > 400) throw new Error('The film page never became ready.')
    await page.clock.runFor(100)
    await page.waitForTimeout(50)
  }
  await page.clock.runFor(4000)
  await page.clock.pauseAt(new Date(Date.now() + 3600_000))

  const { length, opening } = await page.evaluate(() => ({ length: window.film.length, opening: window.film.opening }))
  const first = Math.round(Number(asked.from) * FPS)
  const last = Math.round(Math.min(length, Number(asked.to ?? length)) * FPS)
  const act = { down: () => page.mouse.down(), up: () => page.mouse.up(), key: ({ key }) => page.keyboard.press(key) }
  const total = last - first
  const lead = asked.to || first ? 0 : Math.round(opening * FPS)
  let kept = 0
  for (let frame = 0; frame < last; frame++) {
    const { mouse, inputs } = await page.evaluate((t) => window.film.seek(t), frame / FPS)
    await page.mouse.move(mouse.x, mouse.y)
    for (const input of inputs) await act[input.kind](input)
    await page.clock.runFor(1000 / FPS)
    await page.evaluate(stepAnimations, 1000 / FPS)
    if (frame < first) continue
    await page.screenshot({ path: join(folder, `${String((kept++ + lead) % total).padStart(5, '0')}.png`) })
  }
  await browser.close()
  return kept
}

function ffmpeg(...options) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...options], { stdio: 'inherit' })
}

function encode(folder) {
  const frames = ['-framerate', `${FPS}`, '-i', join(folder, '%05d.png')]
  ffmpeg(...frames, '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(docs, 'demo.mp4'))
  const small = `fps=${GIF_FPS},scale=${GIF_WIDTH}:-1:flags=lanczos`
  const palette = join(folder, 'palette.png')
  ffmpeg(...frames, '-vf', `${small},palettegen=max_colors=128:stats_mode=diff`, palette)
  ffmpeg(...frames, '-i', palette, '-lavfi', `${small}[film];[film][1:v]paletteuse=dither=none:diff_mode=rectangle`, join(docs, 'demo.gif'))
}

function contactSheet(folder, kept, file) {
  const every = Math.max(1, Math.ceil(kept / 24))
  ffmpeg('-framerate', `${FPS}`, '-i', join(folder, '%05d.png'), '-vf', `select=not(mod(n\\,${every})),scale=600:-1,tile=4x6`, '-frames:v', '1', file)
}

const server = await createServer({
  configFile: join(renderer, 'vite.dev.config.ts'), root: renderer, logLevel: 'warn',
  server: { host: '127.0.0.1', port: FIRST_PORT, strictPort: false, fs: { strict: false } }, plugins: [filmFiles],
  optimizeDeps: { entries: ['library.html', 'capture.html'] }
})
await server.listen()
const [address] = server.resolvedUrls.local
mkdirSync(docs, { recursive: true })
const folder = mkdtempSync(join(tmpdir(), 'crumbs-film-'))
try {
  const kept = await shoot(folder)
  if (asked.sheet) contactSheet(folder, kept, asked.sheet)
  else if (!asked.banner) encode(folder)
} finally {
  await server.close()
  if (!process.env.KEEP_FRAMES) rmSync(folder, { recursive: true, force: true })
  else console.log(folder)
}
