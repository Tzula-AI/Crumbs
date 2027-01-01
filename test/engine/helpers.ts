import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Item, Query, QueryResult } from '@shared/types'
import type { DecodedImage, Engine, EngineOptions, PrivateAi } from '../../src/main/engine/contract'
import { openEngine, type EngineInternals } from '../../src/main/engine/engine'

export type Rgb = readonly [number, number, number]

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

export function fakePng(width: number, height: number, colors: readonly Rgb[] = [[200, 200, 200]]): Uint8Array {
  return Uint8Array.from([...pngSignature, width >> 8, width & 255, height >> 8, height & 255, ...colors.flat()])
}

export const soundBytes = (content: string) => new TextEncoder().encode(`OggS ${content}`)

export async function decodeFakePng(bytes: Uint8Array): Promise<DecodedImage> {
  const sampleRgba: number[] = []
  for (let at = 12; at + 2 < bytes.length; at += 3) sampleRgba.push(bytes[at], bytes[at + 1], bytes[at + 2], 255)
  return {
    width: bytes[8] * 256 + bytes[9],
    height: bytes[10] * 256 + bytes[11],
    thumb: Uint8Array.of(0xff, 0xd8, 0xff),
    sampleRgba: Uint8Array.from(sampleRgba)
  }
}

export interface TestSpace {
  dir: string
  open(overrides?: Partial<EngineOptions>, internals?: EngineInternals): Promise<Engine>
  cleanUp(): Promise<void>
}

export const exampleAi: PrivateAi = {
  baseUrl: 'https://ai.example.com/v1',
  model: 'test-model',
  embedModel: 'embed',
  key: 'test-key'
}

export const otherAi = {
  aiProvider: 'other',
  aiBaseUrl: 'https://new.example/v1',
  aiModel: 'test-model',
  embedModel: 'embed'
} as const

export function testSpace(defaults: Partial<EngineOptions> = {}): TestSpace {
  const dir = mkdtempSync(join(tmpdir(), 'crumbs-engine-'))
  const opened: Engine[] = []
  return {
    dir,
    async open(overrides = {}, internals = {}) {
      const engine = await openEngine(
        {
          dir,
          decodeImage: decodeFakePng,
          isBlackIn: async () => true,
          secrets: {
            encrypt: (plain) => new TextEncoder().encode([...plain].reverse().join('')),
            decrypt: (sealed) => [...new TextDecoder().decode(sealed)].reverse().join('')
          },
          onLibraryChange: () => undefined,
          onChatMessage: () => undefined,
          openInBrowser: () => undefined,
          fetch: offline,
          ...defaults,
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

export const withoutTakenWords = 'DROP TRIGGER item_gone; DROP TRIGGER board_gone; DROP TRIGGER style_gone; DROP TABLE taken_words;'
export const withoutHiding = `${withoutTakenWords} ` + 'ALTER TABLE items DROP COLUMN hides_part; ALTER TABLE items DROP COLUMN is_being_marked; ALTER TABLE chat_messages DROP COLUMN is_outdated; '
  + ['hide_notice', 'title_by', 'note_by', 'own_tags', 'unsure_tags', 'agent_tags'].map((name) => `ALTER TABLE items DROP COLUMN ${name};`).join(' ')
  + ['boards', 'styles'].map((table) => ` ALTER TABLE ${table} DROP COLUMN name_by; ALTER TABLE ${table} DROP COLUMN name_sources;`).join('') + ' ALTER TABLE styles DROP COLUMN description_ai;'
export const withoutSounds = `${withoutHiding} DROP TABLE markups; DROP TABLE sound_parts; ALTER TABLE items DROP COLUMN sound_words; ALTER TABLE items DROP COLUMN spoken_text;`

export const v3SavedAt = 1798420156154

export function copyV3Library(dir: string): void {
  cpSync(join(import.meta.dirname, 'fixtures/library-v3'), dir, { recursive: true })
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
  requests: { url: string; authorization: string | null; body: Record<string, unknown> }[]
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
    requests: [],
    embedded: [],
    async fetch(url, init) {
      const body = JSON.parse(String(init?.body))
      ai.requests.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization'), body })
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

export async function fullAnswer(engine: Engine, query: Query): Promise<QueryResult> {
  let answer: QueryResult | undefined
  await eventually(async () => {
    answer = await engine.query(query)
    return !answer.isPending
  })
  return answer!
}

export async function eventually(check: () => boolean | Promise<boolean>): Promise<void> {
  while (!(await check())) await new Promise((resolve) => setTimeout(resolve, 5))
}

export async function titles(items: Promise<{ items: Item[] }>): Promise<string[]> {
  return (await items).items.map((item) => item.title)
}
