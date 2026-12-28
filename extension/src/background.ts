import { NOT_OPEN, type BoardChoice, type BrowserPage, type Described, type Line, type MediaOutcome, type PageFacts, type PageSave, type SentFile, type WebPart } from '@shared/bridge'
import type { PlayingSong, Point, Rect } from '@shared/capture'
import { Connection, mayReadPages } from './connection'
import { sendAddress, sendPicture, sendBlob, type AskPage } from './files'
import { answerWith, isCall, readReply, type PageCall } from './messages'
import { originalOf } from './original'
import type { DescribedHere } from './page'
import type { MediaFacts } from './page/media'
import { PANEL_PORT, type Thumb } from './panel-messages'
import { Problem, Saves } from './saves'
import { stitch } from './stitch'

interface Pointed {
  tabId: number
  point: Point
  frame?: Rect
}

interface Target {
  tabId: number
  id: string
}

const PAGE_SCRIPT = { id: 'crumbs-page', js: ['page.js'], matches: ['http://*/*', 'https://*/*'], allFrames: true, runAt: 'document_idle', persistAcrossSessions: true } as const
const FACTS_DEADLINE_MS = 250
const RECORD_DEADLINE_MS = 20_000
const SAVE_DEADLINE_MS = 120_000
const JUST_LEFT_MS = 2000
const OWN_ORIGIN = location.origin.toLowerCase()

const isOwnPage = (sender?: ChromeSender) => sender?.origin?.toLowerCase() === OWN_ORIGIN

const zooms = new Map<number, number>()
let lastFocus = { windowId: -1, leftAt: 0 }

const pageIn = (tabId: number, frameId = 0): AskPage => async <T>(name: string, value?: unknown) =>
  readReply<T>(await chrome.tabs.sendMessage(tabId, { crumbs: name, with: value } satisfies PageCall, { frameId }))

const within = <T>(ms: number, work: Promise<T>) => Promise.race([work, new Promise<never>((_, fail) => setTimeout(() => fail(new Error('This took too long.')), ms))])

async function addToPage(tabId: number): Promise<AskPage> {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['page.js'] }).catch(() => chrome.scripting.executeScript({ target: { tabId }, files: ['page.js'] }))
  return pageIn(tabId)
}

async function readFacts(tabId: number): Promise<PageFacts | null> {
  const ask = pageIn(tabId)
  return within(FACTS_DEADLINE_MS, ask<PageFacts>('facts').catch(async () => (await addToPage(tabId))<PageFacts>('facts'))).catch(() => null)
}

async function factsOf(tabId: number): Promise<PageFacts> {
  const [{ url = '', title = '' }, facts] = await Promise.all([chrome.tabs.get(tabId), pageIn(tabId)<PageFacts>('facts').catch(() => null)])
  return { url, title, siteName: typeof facts?.siteName === 'string' ? facts.siteName : '' }
}

async function openPages(): Promise<BrowserPage[]> {
  const [windows, tabs] = await Promise.all([chrome.windows.getAll(), chrome.tabs.query({ active: true })])
  const pages = await Promise.all(windows.filter(({ state }) => state !== 'minimized').map(async (window): Promise<BrowserPage | null> => {
    const tab = tabs.find(({ windowId }) => windowId === window.id)
    if (tab?.id === undefined) return null
    const { id: tabId, url = '', title = '' } = tab
    const [facts, zoom] = await Promise.all([/^https?:/.test(url) ? readFacts(tabId) : null, chrome.tabs.getZoom(tabId)])
    zooms.set(tabId, zoom)
    const { left = 0, top = 0, width = 0, height = 0, focused } = window
    const isFront = focused || (lastFocus.windowId === window.id && Date.now() - lastFocus.leftAt < JUST_LEFT_MS)
    return { tabId, bounds: { x: left, y: top, width, height }, isFront, canRead: facts !== null, url, title, siteName: facts?.siteName ?? '' }
  }))
  return pages.filter((page) => page !== null)
}

async function songPlaying(): Promise<PlayingSong | null> {
  const tabs = await chrome.tabs.query({ audible: true })
  for (const { id: tabId, url = '' } of tabs) {
    if (tabId === undefined) continue
    const found = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        const metadata = navigator.mediaSession?.metadata
        if (!metadata?.title) return null
        const area = ({ sizes = '' }: { sizes?: string }) => (Number.parseInt(sizes, 10) || 1) ** 2
        const [artwork] = metadata.artwork.filter(({ src }) => /^https?:/.test(src)).toSorted((one, other) => area(other) - area(one))
        return { title: metadata.title.slice(0, 300), artist: metadata.artist.slice(0, 300), artworkUrl: artwork?.src ?? '' }
      }
    }).catch(() => [])
    const song = found.find(({ result }) => result)?.result
    if (song) return { ...song, url }
  }
  return null
}

async function describePart(line: Line, { tabId, id, wantsText }: Target & { wantsText: boolean }): Promise<Described> {
  const ask = pageIn(tabId)
  const found = { ...(await ask<DescribedHere>('describe', { id, wantsText })), page: await factsOf(tabId) }
  if (found.as !== 'picture') return found
  const picture = await sendPicture(line, found.address, ask)
  return picture ? { as: 'picture', picture, page: found.page } : { as: 'page', page: found.page }
}

async function stitchPage(line: Line, { tabId, id }: Target): Promise<Described> {
  const ask = pageIn(tabId)
  const [picture, page] = [await stitch(tabId, id, ask), await factsOf(tabId)]
  return { as: 'picture', picture: await sendBlob(line, picture, 'page.jpg'), page }
}

async function planOf(target: Target, frameId = 0): Promise<(MediaFacts & { mayRecord?: boolean }) | null> {
  const ask = pageIn(target.tabId, frameId)
  const facts = await ask<MediaFacts | null>('media', { id: target.id })
  if (facts?.how !== 'record' || facts.kind !== 'video') return facts
  const address = await originalOf(target.tabId, frameId, target.id, ask)
  return address ? { ...facts, how: 'file', address, mayRecord: true } : facts
}

async function saveMedia(line: Line, target: Target, frameId = 0): Promise<MediaOutcome> {
  const ask = pageIn(target.tabId, frameId)
  const page = await factsOf(target.tabId)
  const save = (wanted: PageSave) => line.ask<string>('save', wanted, SAVE_DEADLINE_MS)
  const facts = await planOf(target, frameId)
  if (!facts) {
    const address = await ask<string>('picture', { id: target.id })
    const picture = await sendPicture(line, address, ask)
    if (!picture) throw new Error('This picture could not be read.')
    return { itemId: await save({ as: 'file', ...picture, page }), message: '' }
  }
  if (facts.how === 'protected') return saveProtected(line, facts, page, ask, save)
  const sending = facts.how === 'file' ? sendAddress(line, facts.address, facts.kind, ask) : null
  const file = await (facts.mayRecord ? sending?.catch(() => null) : sending)
  if (file) return { itemId: await save({ as: 'file', ...file, page }), message: '' }
  return recordMedia(line, target, facts, page, ask)
}

async function saveProtected(line: Line, { kind, poster }: MediaFacts, page: PageFacts, ask: AskPage, save: (wanted: PageSave) => Promise<string>): Promise<MediaOutcome> {
  const picture: SentFile | null = poster ? await sendPicture(line, poster, ask) : null
  const itemId = await save({ as: 'link', page, ...(picture && { picture }) })
  return { itemId, message: `Protected ${kind}. Saved its ${picture ? 'link, title and poster' : 'link and title'} instead.` }
}

async function recordMedia(line: Line, { tabId, id }: Target, { kind }: MediaFacts, page: PageFacts, ask: AskPage): Promise<MediaOutcome> {
  const zoom = await chrome.tabs.getZoom(tabId)
  try {
    const { limitMs, region } = await ask<{ limitMs: number; region: Rect | null }>('media-prepare', { id, zoom })
    const recording = await line.ask<string>('record-start', { region, limitMs, page }, RECORD_DEADLINE_MS)
    await Promise.race([ask('media-play', { limitMs }), line.ask('record-saved', { recording }, 0)])
    const itemId = await line.ask<string>('record-finish', { recording }, SAVE_DEADLINE_MS)
    return { itemId, message: `Recorded the ${kind} as it played.` }
  } finally {
    await ask('media-restore').catch(() => {})
  }
}

const connection = new Connection({
  pages: openPages,
  parts: ({ tabId, ...pointed }: Pointed) => pageIn(tabId)<WebPart[] | null>('parts', { ...pointed, zoom: zooms.get(tabId) ?? 1 }),
  scrolling: ({ tabId, ...pointed }: Pointed) => pageIn(tabId)<WebPart | null>('scrolling', { ...pointed, zoom: zooms.get(tabId) ?? 1 }),
  describe: async (target: Target & { wantsText: boolean }) => describePart(await connection.ready(), target),
  stitch: async (target: Target) => stitchPage(await connection.ready(), target),
  'media-plan': async (target: Target) => (await planOf(target))?.how ?? null,
  'save-media': async (target: Target) => saveMedia(await connection.ready(), target),
  song: songPlaying
})

async function savePage(): Promise<MediaOutcome> {
  const line = await connection.ready()
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined || !/^https?:/.test(tab.url ?? '')) throw new Error('This page can not be saved.')
  const ask = await addToPage(tab.id)
  const picture = await stitch(tab.id, '', ask)
  const page = await factsOf(tab.id)
  return { itemId: await line.ask<string>('save', { as: 'file', ...(await sendBlob(line, picture, 'page.jpg')), page } satisfies PageSave, SAVE_DEADLINE_MS), message: '' }
}

const saves = new Saves({
  note: async (id, draft) => (await connection.ready()).ask('note', { id, ...draft }),
  undo: async (id) => (await connection.ready()).ask('undo', { id }),
  open: async (id) => (await connection.ready()).ask('open', { id }),
  openApp: () => connection.openApp(),
  tellPage: (tabId, frameId, news) => void pageIn(tabId, frameId)('panel-news', news).catch(() => {})
})

async function saveWhenReady(target: Target, frameId: number): Promise<MediaOutcome> {
  const state = await connection.currentState()
  if (state === 'closed') throw new Problem(NOT_OPEN, true)
  if (state !== 'ready') throw new Problem('Open Crumbs and turn on the browser extension, under Settings.', false)
  return saveMedia(await connection.ready(), target, frameId)
}

async function thumbFrom({ address, rect, viewWidth }: Thumb, windowId: number): Promise<string> {
  if (address || !rect) return address
  const shot = await createImageBitmap(await (await fetch(await chrome.tabs.captureVisibleTab(windowId, { format: 'png' }))).blob())
  const scale = shot.width / viewWidth
  const { x, y, width, height } = { x: Math.max(0, rect.x) * scale, y: Math.max(0, rect.y) * scale, width: rect.width * scale, height: rect.height * scale }
  const fit = Math.min(width / 120, height / 80)
  const canvas = new OffscreenCanvas(120, 80)
  canvas.getContext('2d', { willReadFrequently: true })!.drawImage(shot, x + (width - 120 * fit) / 2, y + (height - 80 * fit) / 2, 120 * fit, 80 * fit, 0, 0, 120, 80)
  shot.close()
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer())
  return `data:image/jpeg;base64,${btoa(String.fromCharCode(...bytes))}`
}

type Calls = Record<string, (value: never, sender: ChromeSender) => unknown>

const fromPages: Calls = {
  'may-show-mark': mayReadPages,
  'start-save': async ({ id, thumb }: { id: string; thumb: Thumb }, { tab, frameId = 0 }) => {
    const { id: tabId, windowId } = tab!
    const picture = await thumbFrom(thumb, windowId).catch(() => '')
    return saves.start(tabId!, frameId, saveWhenReady({ tabId: tabId!, id }, frameId), picture)
  },
  'save-ended': ({ token }: { token: string }, { tab }) => saves.ended(token, tab!.id!),
  'panel-sight': ({ token, isClear }: { token: string; isClear: boolean }, { tab }) => saves.showSight(token, tab!.id!, isClear),
  'open-saved': ({ token }: { token: string }, { tab }) => saves.open(token, tab!.id!)
}

const fromOwnPages: Calls = {
  status: async () => ({ state: await connection.currentState(), canReadPages: await mayReadPages() }),
  'open-app': () => connection.openApp(),
  'save-page': savePage,
  boards: async () => (await connection.ready()).ask<BoardChoice[]>('boards'),
  'create-board': async (value: unknown) => (await connection.ready()).ask<BoardChoice>('create-board', value),
  'choose-area': async () => (await connection.ready()).ask('choose-area')
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !isCall(message)) return
  const isOwn = isOwnPage(sender)
  const calls = isOwn ? fromOwnPages : fromPages
  if (!Object.hasOwn(calls, message.crumbs) || (!isOwn && sender.tab?.id === undefined)) return
  answerWith(() => calls[message.crumbs](message.with as never, sender), reply)
  return true
})
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === PANEL_PORT && isOwnPage(port.sender)) saves.meet(port)
  else port.disconnect()
})

async function followAccess(): Promise<void> {
  const mayRead = await mayReadPages()
  const known = await chrome.scripting.getRegisteredContentScripts({ ids: [PAGE_SCRIPT.id] })
  if (known.length && !mayRead) await chrome.scripting.unregisterContentScripts({ ids: [PAGE_SCRIPT.id] })
  if (mayRead && !known.length) await chrome.scripting.registerContentScripts([{ ...PAGE_SCRIPT, js: [...PAGE_SCRIPT.js], matches: [...PAGE_SCRIPT.matches] }])
  if (mayRead) {
    const tabs = await chrome.tabs.query({ url: [...PAGE_SCRIPT.matches] })
    await Promise.allSettled(tabs.map(({ id }) => (id === undefined ? undefined : addToPage(id))))
  }
  if ((await connection.currentState()) === 'ready') (await connection.ready()).tell('access', { canReadPages: mayRead })
}

chrome.runtime.onInstalled.addListener(() => void followAccess())
chrome.permissions.onAdded.addListener(() => void followAccess())
chrome.permissions.onRemoved.addListener(() => void followAccess())
chrome.runtime.onStartup.addListener(() => connection.connect())
chrome.tabs.onActivated.addListener(() => connection.connect())
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) lastFocus = { ...lastFocus, leftAt: Date.now() }
  else lastFocus = { windowId, leftAt: Infinity }
  connection.connect()
})
connection.connect()
