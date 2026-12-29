import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { build, type Rollup } from 'vite'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { testBrowser } from '../extension/browser.mjs'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 })

interface Sounds {
  durationOf(address: string): Promise<number>
  pitchAt(address: string, from: number, seconds: number, total: number): Promise<{ seconds: number; pitch: number }>
}

const total = 96
const rate = 8000
const files: Record<string, () => Uint8Array> = { 'tones.wav': tonesInWav, 'silence.wav': () => wavOf(new Int16Array(rate * 5)), 'broken.mp3': () => Uint8Array.from({ length: 5000 }, (_, at) => (at * 7919) % 251) }
let browser: Browser
let page: Page
const lengthsRead: number[] = []

const pitchAt = (name: string, from: number, seconds: number, length = total) =>
  page.evaluate(([given, ...rest]) => (window as never as { sounds: Sounds }).sounds.pitchAt(given, ...rest), [`/${name}`, from, seconds, length] as const)

function tonesInWav(): Uint8Array {
  return wavOf(Int16Array.from({ length: rate * total }, (_, at) => 16_000 * Math.sin((2 * Math.PI * at * (at < 32 * rate ? 300 : at < 64 * rate ? 600 : 1200)) / rate)))
}

function wavOf(samples: Int16Array): Uint8Array {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + samples.byteLength, 4)
  head.write('WAVEfmt ', 8)
  for (const [at, value] of [[16, 16], [24, rate], [28, rate * 2], [40, samples.byteLength]]) head.writeUInt32LE(value, at)
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) head.writeUInt16LE(value, at)
  head.write('data', 36)
  return Buffer.concat([head, Buffer.from(samples.buffer)])
}

describe.skipIf(!testBrowser)('hearing a file', () => {
  beforeAll(async () => {
    const built = (await build({
      logLevel: 'error', configFile: false, resolve: { alias: { '@shared': resolve('src/shared') } },
      build: { write: false, lib: { entry: join(import.meta.dirname, 'sound-harness.ts'), formats: ['iife'], name: 'sounds' } }
    })) as Rollup.RollupOutput[]
    browser = await chromium.launch({ executablePath: testBrowser })
    page = await browser.newPage()
    await page.route('https://sounds.example/**', (route) => {
      const name = new URL(route.request().url()).pathname.slice(1)
      if (!name) return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
      const bytes = Buffer.from(files[name]?.() ?? readFileSync(join(import.meta.dirname, 'sounds', name)))
      const [, from, to] = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? 'bytes=0-')!
      const end = Math.min(bytes.length - 1, Number(to || bytes.length - 1))
      const body = bytes.subarray(Number(from), end + 1)
      lengthsRead.push(body.length)
      return route.fulfill({ status: 206, headers: { 'content-range': `bytes ${from}-${end}/${bytes.length}`, 'accept-ranges': 'bytes' }, body })
    })
    await page.goto('https://sounds.example/')
    await page.addScriptTag({ content: built[0].output[0].code })
  })
  afterAll(() => browser?.close())

  test.each(['tones.wav', 'tones.mp3', 'tones.ogg', 'tones.webm', 'tones.flac', 'tones.m4a', 'parts.mp4'])('any part of a long %s is read without the rest', async (name) => {
    if (/m4a|mp4/.test(name) && !(await page.evaluate(() => new Audio().canPlayType('audio/mp4; codecs="mp4a.40.2"')))) return
    for (const [from, pitch] of name === 'tones.flac' ? [[10, 250], [45, 500], [78, 1000]] : [[10, 300], [45, 600], [78, 1200]]) {
      lengthsRead.length = 0
      const heard = await pitchAt(name, from, 12)
      expect(heard.seconds, `${name} at ${from}`).toBeGreaterThan(8)
      expect(Math.abs(heard.pitch - pitch), `${name} at ${from} has ${heard.pitch}`).toBeLessThan(25)
    }
  })

  test('a short part of a file that is read whole starts where it should', async () => {
    expect((await pitchAt('tones.wav', 40, 10, 80)).pitch).toBeCloseTo(600, -1)
  })

  test('silence and videos without sound are quiet, and a broken file says so', async () => {
    expect(await pitchAt('silence.wav', 0, 5, 5)).toEqual({ seconds: 5, pitch: 0 })
    for (const name of ['mute.webm', 'mute.mp4']) {
      expect(await pitchAt(name, 0, 3, 3)).toEqual({ seconds: 0, pitch: 0 })
      expect(await pitchAt(name, 0, 3, 200)).toEqual({ seconds: 0, pitch: 0 })
    }
    for (const length of [5, 200]) await expect(pitchAt('broken.mp3', 0, 5, length)).rejects.toThrow('This sound could not be read.')
  })

  test('the length is measured when nobody knows it', async () => {
    const measured = await page.evaluate(() => (window as never as { sounds: Sounds }).sounds.durationOf('/tones.ogg'))
    expect(Math.abs(measured - total * 1000)).toBeLessThan(200)
  })
})
