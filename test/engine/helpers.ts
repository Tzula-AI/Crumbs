import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Item } from '@shared/types'
import type { DecodedImage, Engine, EngineOptions } from '../../src/main/engine/contract'
import { openEngine, type EngineInternals } from '../../src/main/engine/engine'

export type Rgb = readonly [number, number, number]

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

export function fakePng(width: number, height: number, colors: readonly Rgb[] = [[200, 200, 200]]): Uint8Array {
  return Uint8Array.from([...pngSignature, width >> 8, width & 255, height >> 8, height & 255, ...colors.flat()])
}

export async function decodeFakePng(bytes: Uint8Array): Promise<DecodedImage> {
  const sampleRgba: number[] = []
  for (let at = 12; at + 2 < bytes.length; at += 3) sampleRgba.push(bytes[at], bytes[at + 1], bytes[at + 2], 255)
  return {
    width: bytes[8] * 256 + bytes[9],
    height: bytes[10] * 256 + bytes[11],
    thumbJpeg: Uint8Array.of(0xff, 0xd8, 0xff),
    sampleRgba: Uint8Array.from(sampleRgba)
  }
}

export interface TestSpace {
  dir: string
  open(overrides?: Partial<EngineOptions>, internals?: EngineInternals): Promise<Engine>
  cleanUp(): Promise<void>
}

export function testSpace(): TestSpace {
  const dir = mkdtempSync(join(tmpdir(), 'crumbs-engine-'))
  const opened: Engine[] = []
  return {
    dir,
    async open(overrides = {}, internals = {}) {
      const engine = await openEngine(
        {
          dir,
          decodeImage: decodeFakePng,
          secrets: {
            encrypt: (plain) => new TextEncoder().encode([...plain].reverse().join('')),
            decrypt: (sealed) => [...new TextDecoder().decode(sealed)].reverse().join('')
          },
          onLibraryChange: () => undefined,
          fetch: offline,
          ...overrides
        },
        { aiBackoffMs: [5, 5], pageBackoffMs: [5], ...internals }
      )
      opened.push(engine)
      return engine
    },
    async cleanUp() {
      await Promise.all(opened.map((engine) => engine.close()))
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

export const offline: typeof fetch = async () => {
  throw new TypeError('offline')
}

const meanings = ['office desk workspace work', 'sea ocean wave beach', 'jazz music saxophone concert', 'bread cake food bakery']

export function meaningVector(text: string): number[] {
  const lower = text.toLowerCase()
  const scores = meanings.map((words) => words.split(' ').filter((word) => lower.includes(word)).length)
  return [...scores, scores.some(Boolean) ? 0.1 : 1]
}

export interface FakeAi {
  fetch: typeof fetch
  chats: { system: string; content: unknown }[]
  embedded: string[]
}

export const goodDescription = {
  title: 'Quiet corner',
  summary: 'A calm office desk by a window.',
  tags: ['Interior', '#calm', 'workspace'],
  readable_text: 'HELLO'
}

export function fakeAi(
  answer: (content: unknown, call: number) => unknown = () => goodDescription,
  embed: (text: string) => Promise<number[]> | number[] = meaningVector
): FakeAi {
  const ai: FakeAi = {
    chats: [],
    embedded: [],
    async fetch(url, init) {
      const body = JSON.parse(String(init?.body))
      if (String(url).endsWith('/embeddings')) {
        ai.embedded.push(body.input)
        return Response.json({ data: [{ embedding: await embed(body.input) }] })
      }
      const [system, user] = body.messages
      ai.chats.push({ system: system.content, content: user.content })
      const reply = await answer(user.content, ai.chats.length)
      if (reply instanceof Response) return reply
      const content = typeof reply === 'string' ? reply : JSON.stringify(reply)
      return Response.json({ choices: [{ message: { content } }] })
    }
  }
  return ai
}

export async function settled(engine: Engine, id: string): Promise<Item> {
  for (;;) {
    const item = await engine.get(id)
    if (!item) throw new Error('The item disappeared')
    if (item.ai !== 'pending') return item
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export async function eventually(check: () => boolean | Promise<boolean>): Promise<void> {
  while (!(await check())) await new Promise((resolve) => setTimeout(resolve, 5))
}

export async function titles(items: Promise<{ items: Item[] }>): Promise<string[]> {
  return (await items).items.map((item) => item.title)
}
