import type { Answer, Board, BoardDetail, CaptureApi, HexColor, Item, ItemType, CrumbsApi, PermissionState, Placement, Query, SaveInput, Settings } from '@shared/types'
import { providerPresets, type SignInProvider } from '@shared/providers'
import * as art from './art'

type Seed = Partial<Item> & { title: string; type: ItemType; picture?: art.Art }

const HOUR = 3600_000
const params = new URLSearchParams(location.search)
const scenario = new Set((params.get('fake') ?? '').split(',').filter(Boolean))
const repeat = Number(params.get('n') ?? 0)

const seeds: Seed[] = [
  { type: 'image', title: 'Ceramics fair poster', picture: art.poster(['#efe6d5', '#e2512d', '#1f3a5f', '#f2b632', '#1a1a1a'], 'Clay and fire', 'Lisbon ceramics fair, May 9 to 12'), source: 'Are.na', url: 'https://www.are.na/block/2291873', tags: ['poster', 'typography', 'swiss'], note: 'Love the oversized circle against the tilted bars.', aiSummary: 'A Swiss style event poster with a large red circle, tilted navy and yellow bars and heavy sans serif type on cream.' },
  { type: 'image', title: 'Analytics dashboard with soft cards', picture: art.dashboard(['#f6f5f2', '#3d5afe', '#ff8a5b', '#17b890', '#1b1c1f']), source: 'Dribbble', url: 'https://dribbble.com/shots/24418830', tags: ['dashboard', 'ui', 'office'], aiSummary: 'A light analytics dashboard with a sidebar, three summary cards, a two line chart and a compact table.' },
  { type: 'image', title: 'Living room with rust sofa', picture: art.interior(['#e9dfd0', '#b5532e', '#e0a43a', '#a57b55', '#2a2622']), source: 'Pinterest', url: 'https://www.pinterest.com/pin/61220876', tags: ['interior', 'warm', 'living room'], note: 'Rust and ochre for the office corner?', aiSummary: 'A warm living room with a rust sofa, an ochre cushion, an arc floor lamp and a framed abstract print.' },
  { type: 'music', title: 'Low Tide', artist: 'Marlowe Kite', picture: art.album(['#12263a', '#f4d35e', '#ee964b', '#f95738', '#0d1b2a'], 'sun'), source: 'Spotify', url: 'https://open.spotify.com/track/4f1LowTide', tags: ['ambient', 'evening'], aiSummary: 'A slow ambient track. The cover shows a yellow sun sinking behind navy stripes.' },
  { type: 'image', title: 'Sign in screen for a reading app', picture: art.phone(['#fbf7ef', '#274c43', '#e9b872', '#d96c4a', '#1d2a26'], 'Good evening'), source: 'Mobbin', url: 'https://mobbin.com/screens/8840', tags: ['mobile', 'ui', 'onboarding'], aiSummary: 'A mobile home screen with a serif greeting, a large illustrated card and a floating tab bar.' },
  { type: 'note', title: 'Studio rule', note: 'Pick two typefaces and one accent, then stop. Everything else comes from spacing.', tags: ['principles'] },
  { type: 'image', title: 'Dusk over layered hills', picture: art.landscape(['#f2c9a1', '#f08a5d', '#b83b5e', '#6a2c70', '#2d1b3d']), source: 'Unsplash', url: 'https://unsplash.com/photos/dusk-hills', tags: ['landscape', 'gradient', 'sunset'], aiSummary: 'Layered hills at dusk, moving from peach sky through coral to deep plum in the foreground.' },
  { type: 'image', title: 'Serif specimen for a wine label', picture: art.specimen(['#f3efe6', '#7a1f2b', '#c9a227', '#1f2a44', '#141414'], 'Rg', 'Canela Deck, regular'), source: 'Fonts In Use', url: 'https://fontsinuse.com/uses/52110', tags: ['typography', 'serif', 'branding'], aiSummary: 'A type specimen showing two large serif letters with the alphabet and numerals below.' },
  { type: 'link', title: 'The grid system that built Swiss design', url: 'https://www.eyemagazine.com/feature/article/the-grid', source: 'Eye Magazine', tags: ['typography', 'history'], aiSummary: 'An essay on how modular grids shaped post war Swiss posters and still inform interface layout today.', readableText: 'The grid arrived as a moral position before it became a tool. Designers in Zurich and Basel treated the page as a field of equal units, and argued that clarity was a form of honesty.\n\nWhat survives today is less the look than the habit: decide the structure first, then let content find its place.' },
  { type: 'image', title: 'Concrete housing block, morning light', picture: art.architecture(['#cfe3ee', '#e8e2d6', '#c9b79c', '#9f9282', '#2a2c33']), source: 'Instagram', url: 'https://www.instagram.com/p/C8archblock', tags: ['architecture', 'brutalism', 'facade'], aiSummary: 'Pale concrete housing blocks with a regular window grid under a clear blue sky.' },
  { type: 'music', title: 'Paper Rooms', artist: 'Ines Valdor', picture: art.album(['#f1e4d3', '#d1495b', '#00798c', '#edae49', '#30323d'], 'rings'), source: 'Apple Music', url: 'https://music.apple.com/album/paper-rooms/1700', tags: ['jazz', 'focus'], aiSummary: 'A warm jazz record. Concentric rings in red, teal and amber on the cover.' },
  { type: 'image', title: 'Three vases in terracotta and sage', picture: art.stillLife(['#ece4d8', '#c2643c', '#8a9a7b', '#e3b9a0', '#b89b7c']), source: 'Pinterest', url: 'https://www.pinterest.com/pin/88213307', tags: ['ceramics', 'still life', 'warm'], aiSummary: 'Three hand thrown vases in terracotta, sage and blush on a wooden table.' },
  { type: 'image', title: 'Identity board for a coffee roaster', picture: art.brandBoard(['#f4efe7', '#1f4d3a', '#e07a3f', '#f2c14e', '#17201c'], 'Tern'), source: 'Behance', url: 'https://www.behance.net/gallery/190044', tags: ['branding', 'identity', 'palette'], note: 'Reference for the Tzula deck.', aiSummary: 'A brand board with a green logo tile, wordmark, four colour swatches and a type sample.' },
  { type: 'image', title: 'Quarter circle tile pattern', picture: art.pattern(['#f7f1e5', '#e4572e', '#17bebb', '#ffc914', '#2e282a']), source: 'Are.na', url: 'https://www.are.na/block/1984420', tags: ['pattern', 'geometric'], aiSummary: 'A grid of quarter circle tiles in orange, teal, yellow and charcoal.' },
  { type: 'image', title: 'Landing page with serif headline', picture: art.landing(['#f7f4ee', '#ff5c39', '#cfe0d4', '#27403a', '#161616'], ['Slow tools', 'for fast teams']), source: 'Land-book', url: 'https://land-book.com/websites/41102', tags: ['web', 'landing page', 'serif'], aiSummary: 'A website hero with a two line serif headline, one orange button and a soft green illustration block.' },
  { type: 'link', title: 'A field guide to colour in interiors', url: 'https://www.apartamentomagazine.com/stories/colour-field-guide', source: 'Apartamento', tags: ['interior', 'colour'], aiSummary: 'Practical notes on choosing wall colours from the light a room gets, with examples from six homes.' },
  { type: 'image', title: 'Magazine spread, issue seven', picture: art.editorial(['#f5f1ea', '#d7263d', '#c5d5cb', '#1b998b', '#1a1a1a'], '07'), source: 'Savee', url: 'https://savee.it/i/kq2x1', tags: ['editorial', 'layout', 'typography'], aiSummary: 'A two page magazine layout with a large red numeral, text columns and a portrait illustration.' },
  { type: 'music', title: 'Glass Motorway', artist: 'North Avenue', picture: art.album(['#101010', '#ff3366', '#20a4f3', '#f6f7eb', '#f6f7eb'], 'waves', 4), source: 'YouTube', url: 'https://www.youtube.com/watch?v=gl4ssM0t0r', tags: ['synth', 'night drive'], aiSummary: 'A synth track with a driving beat. Bright waves on black on the cover.' },
  { type: 'image', title: 'Olive oil bottle with paper label', picture: art.packaging(['#e8e4d9', '#59663a', '#d98f2b', '#cdbfa3', '#20241a'], 'Oliva'), source: 'Instagram', url: 'https://www.instagram.com/p/C7packoliva', tags: ['packaging', 'label', 'serif'], aiSummary: 'A dark green bottle with a cream paper label set in a serif face.' },
  { type: 'image', title: 'Dark dashboard for a trading desk', picture: art.dashboard(['#15171c', '#7cf2c4', '#ffb84d', '#6aa8ff', '#f1f2f4']), source: 'Dribbble', url: 'https://dribbble.com/shots/23991204', tags: ['dashboard', 'ui', 'dark'], aiSummary: 'A dark dashboard with mint and amber chart lines, summary cards and a table.' },
  { type: 'image', title: 'Film night poster', picture: art.poster(['#16213e', '#e94560', '#f5c26b', '#0f3460', '#f4f1e8'], 'Night bus', 'Open air cinema, every Friday in July'), source: 'Pinterest', url: 'https://www.pinterest.com/pin/40028811', tags: ['poster', 'typography', 'dark'], aiSummary: 'A dark blue poster with a red circle, gold bar and bold cream type.' },
  { type: 'image', title: 'Bedroom in sage and linen', picture: art.interior(['#dfe3d6', '#7d8f77', '#d9b08c', '#bfa27e', '#2b2d28']), source: 'Instagram', url: 'https://www.instagram.com/p/C9sagebedroom', tags: ['interior', 'calm', 'green'], aiSummary: 'A calm room in sage green and linen tones with soft daylight from the window.' },
  { type: 'note', title: 'Names for the album', note: 'Low Tide, Paper Rooms, Salt Flat, The Long Yes', tags: ['naming'] },
  { type: 'image', title: 'Polka cover study', picture: art.album(['#f2e9dc', '#2d6a4f', '#e76f51', '#264653', '#1b1b1b'], 'dots', 9), source: 'Are.na', url: 'https://www.are.na/block/2610031', tags: ['cover art', 'geometric'], aiSummary: 'A square cover study made of dots in green, coral and deep blue.' },
  { type: 'image', title: 'Italic specimen', picture: art.specimen(['#1c1b1a', '#f25c54', '#f7b267', '#4d908e', '#f4efe6'], 'fa', 'Editorial New, ultralight italic', true), source: 'Fonts In Use', url: 'https://fontsinuse.com/uses/49002', tags: ['typography', 'serif', 'dark'], aiSummary: 'A dark type specimen showing two large italic serif letters.' },
  { type: 'image', title: 'Coastal hills in blue', picture: art.landscape(['#dcecf2', '#f7d08a', '#7fb7be', '#3a7ca5', '#16425b']), source: 'Unsplash', url: 'https://unsplash.com/photos/coastal-blue', tags: ['landscape', 'blue', 'calm'], aiSummary: 'Soft blue hills fading into a pale sky with a low yellow sun.' },
  { type: 'music', title: 'Half Light', artist: 'Odile Ferran', picture: art.album(['#ede7dd', '#3a506b', '#f2a65a', '#c8553d', '#1c2541'], 'halves'), source: 'SoundCloud', url: 'https://soundcloud.com/odile-ferran/half-light', tags: ['piano', 'focus'], aiSummary: 'A quiet piano piece. Two half circles in slate and amber on the cover.' },
  { type: 'image', title: 'Budgeting app, home screen', picture: art.phone(['#111418', '#b8f2a6', '#3d4a5c', '#f2c57c', '#f3f4f6'], 'This month'), source: 'Mobbin', url: 'https://mobbin.com/screens/9127', tags: ['mobile', 'ui', 'dark'], ai: 'pending', aiSummary: '' },
  { type: 'image', title: 'Tower at golden hour', picture: art.architecture(['#f6d9b0', '#e9c8a0', '#c98f63', '#8c5a3c', '#3b2a20'], 11), source: 'Instagram', url: 'https://www.instagram.com/p/C6goldentower', tags: ['architecture', 'warm'], ai: 'failed', aiError: 'The AI server did not answer. Check your connection and try again.', aiSummary: '' },
  { type: 'image', title: 'Studio site for a ceramics maker', picture: art.landing(['#efe9df', '#3b6064', '#e3c9a8', '#c8553d', '#1e1e1e'], ['Made by', 'hand, slowly']), source: 'Land-book', url: 'https://land-book.com/websites/38770', tags: ['web', 'ceramics', 'serif'], aiSummary: 'A studio website with a serif headline, a teal button and a terracotta circle on sand.' }
]

function toItem(seed: Seed, index: number, id = `i${index + 1}`): Item {
  const { picture, ...rest } = seed
  return {
    id, note: '', aiSummary: '', readableText: '', tags: [], url: '', source: '', artist: '', aiError: '', boardIds: [],
    colorsByDominance: picture?.colors ?? [],
    image: picture?.src ?? '', thumb: picture?.src ?? '', width: picture?.width ?? 0, height: picture?.height ?? 0,
    createdAt: Date.now() - index * 7 * HOUR, ai: 'ready',
    ...rest
  }
}

let items: Item[] = scenario.has('empty') ? [] : seeds.map((seed, index) => toItem(seed, index))
if (repeat > items.length) {
  const base = items
  items = Array.from({ length: repeat }, (_, index) => ({ ...base[index % base.length], id: `i${index + 1}`, createdAt: Date.now() - index * HOUR }))
}
if (scenario.has('nokey')) items = items.map(item => ({ ...item, ai: 'off', aiError: '' }))

let binned: Item[] = []
const boardRecords: { id: string; name: string; createdAt: number; placements: Placement[] }[] = []
const listeners = new Set<() => void>()
const navigateListeners = new Set<Parameters<CrumbsApi['onNavigateRequest']>[0]>()
let counter = 1000

const ACCOUNT = 'ilse@example.com'
const signedIn = new Set<SignInProvider>(scenario.has('signedin') ? ['openai'] : [])
let stopSignIn: (() => void) | null = null

let settings: Settings = {
  aiEnabled: !scenario.has('nokey'), aiProvider: scenario.has('nokey') ? 'not-chosen' : 'openai', hasPrivateAi: scenario.has('private'),
  aiAccess: scenario.has('signedin') || scenario.has('signedout') ? 'account' : 'key', aiAccountName: scenario.has('signedin') ? ACCOUNT : '',
  aiBaseUrl: providerPresets.openai.baseUrl, aiModel: providerPresets.openai.model, embedModel: providerPresets.openai.embedModel,
  hasKey: !scenario.has('nokey') && !scenario.has('signedin') && !scenario.has('signedout'), shortcutCapture: 'Alt+Shift+S', shortcutArea: 'Alt+Shift+A', shortcutSearch: 'Alt+Shift+F',
  showButton: true, openAtLogin: false, theme: (params.get('theme') as Settings['theme'] | null) ?? 'system'
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const changed = () => listeners.forEach(listener => listener())
const find = (id: string) => items.find(item => item.id === id)

function rgb(hex: string) {
  const value = parseInt(hex.slice(1), 16)
  return [value >> 16 & 255, value >> 8 & 255, value & 255]
}
function distance(a: string, b: string) {
  const [r1, g1, b1] = rgb(a), [r2, g2, b2] = rgb(b)
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2)
}
function matches(item: Item, text: string) {
  const haystack = [item.title, item.note, item.aiSummary, item.source, item.artist, ...item.tags].join(' ').toLowerCase()
  return text.toLowerCase().split(/\s+/).filter(Boolean).every(word => haystack.includes(word))
}

function placeAfter(placements: Placement[], added: Item[]): Placement[] {
  const next = [...placements]
  let x = next.reduce((max, p) => Math.max(max, p.x + p.w), 0)
  if (next.length) x += 40
  let z = next.reduce((max, p) => Math.max(max, p.z), 0)
  for (const item of added) {
    const h = 280, w = item.width ? Math.round(h * item.width / item.height) : 240
    next.push({ itemId: item.id, x, y: 0, w, h, z: ++z })
    x += w + 40
  }
  return next
}

function boardSummary(record: (typeof boardRecords)[number]): Board {
  const members = record.placements.map(p => find(p.itemId)).filter((item): item is Item => !!item)
  return { id: record.id, name: record.name, createdAt: record.createdAt, count: members.length, covers: members.filter(item => item.thumb).slice(0, 4).map(item => item.thumb) }
}

function syncBoardIds() {
  items = items.map(item => {
    const boardIds = boardRecords.filter(record => record.placements.some(p => p.itemId === item.id)).map(record => record.id)
    return boardIds.join() === item.boardIds.join() ? item : { ...item, boardIds }
  })
}

function makeBoard(name: string, ids: string[], scatter = false) {
  const record = { id: `b${++counter}`, name, createdAt: Date.now(), placements: [] as Placement[] }
  record.placements = placeAfter([], ids.map(find).filter((item): item is Item => !!item))
  if (scatter) record.placements = record.placements.map((p, index) => ({ ...p, x: (index % 3) * 420 + (index % 2) * 30, y: Math.floor(index / 3) * 360 + (index % 3) * 24 }))
  boardRecords.push(record)
  syncBoardIds()
  return record
}

if (items.length) {
  makeBoard('Office refresh', ['i3', 'i12', 'i22', 'i2', 'i16', 'i10'], true)
  makeBoard('Poster references', ['i1', 'i21', 'i8', 'i17', 'i14'], true)
  makeBoard('Album cover', ['i4', 'i11', 'i24', 'i7'], true)
}

function aiReady() {
  if (!settings.aiEnabled) return false
  return settings.aiProvider === 'private' || (settings.aiAccess === 'account' ? !!settings.aiAccountName : settings.hasKey)
}

function finishReading(id: string) {
  if (!aiReady()) return
  void wait(2200).then(() => {
    items = items.map(item => item.id === id ? { ...item, ai: 'ready', title: item.title || 'Saved picture', aiSummary: 'A picture you saved just now.', tags: item.tags.length ? item.tags : ['new'] } : item)
    changed()
  })
}

async function pictureOf(file: Blob) {
  const src = URL.createObjectURL(file)
  const image = new Image()
  image.src = src
  await image.decode().catch(() => undefined)
  return { src, width: image.naturalWidth || 800, height: image.naturalHeight || 600 }
}

function add(partial: Partial<Item> & { type: ItemType }, boardId?: string): Item {
  const item = toItem({ title: '', ai: aiReady() ? 'pending' : 'off', ...partial }, 0, `n${++counter}`)
  item.createdAt = Date.now()
  items = [item, ...items]
  if (boardId) {
    const record = boardRecords.find(board => board.id === boardId)
    if (record) record.placements = placeAfter(record.placements, [item])
    syncBoardIds()
  }
  finishReading(item.id)
  changed()
  return find(item.id)!
}

const api: CrumbsApi = {
  platform: (params.get('platform') as CrumbsApi['platform'] | null) ?? 'darwin',

  async query(q: Query) {
    let found = items
    if (q.boardId) found = found.filter(item => item.boardIds.includes(q.boardId!))
    if (q.type) found = found.filter(item => item.type === q.type)
    if (q.tag) found = found.filter(item => item.tags.includes(q.tag!))
    if (q.text) found = found.filter(item => matches(item, q.text!))
    if (q.nearColor) found = found.filter(item => item.colorsByDominance.slice(0, 4).some(color => distance(color, q.nearColor!) < 90))
    const offset = q.offset ?? 0
    return { items: found.slice(offset, offset + (q.limit ?? found.length)), total: found.length }
  },
  async get(id) { return find(id) ?? null },
  async similar(id, limit = 6) {
    const item = find(id)
    if (!item) return []
    return items.filter(other => other.id !== id && other.title !== item.title)
      .map(other => ({ other, score: other.tags.filter(tag => item.tags.includes(tag)).length * 2 + (other.type === item.type ? 1 : 0) }))
      .filter(entry => entry.score > 1).sort((a, b) => b.score - a.score).slice(0, limit).map(entry => entry.other)
  },
  async ask(question): Promise<Answer> {
    await wait(700)
    if (scenario.has('askfail')) throw new Error('The AI server did not answer. Check your connection and try again.')
    const words = question.toLowerCase().split(/\W+/).filter(word => word.length > 2 && !['what', 'which', 'have', 'saved', 'the', 'for', 'show', 'did', 'that', 'with', 'about', 'ideas', 'any'].includes(word))
    const based = items.filter(item => words.some(word => matches(item, word))).slice(0, 6)
    if (!based.length) return { text: 'Nothing you have saved covers that yet.', items: [] }
    const names = based.slice(0, 3).map(item => item.title)
    return { text: `You saved ${based.length} things about this. The closest are ${names.join(', ')}. They share warm, muted colours and plain shapes, so they would sit well together on one board.`, items: based }
  },
  async mostUsedTags(limit = 12) {
    const counts = new Map<string, number>()
    for (const item of items) for (const tag of item.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count).slice(0, limit)
  },

  async save(input: SaveInput) {
    const shared = { note: input.note ?? '', source: input.source ?? '' }
    if (input.kind === 'image') {
      const picture = await pictureOf(new Blob([input.bytes as BlobPart]))
      return add({ type: 'image', ...shared, image: picture.src, thumb: picture.src, width: picture.width, height: picture.height, url: input.pageUrl ?? '', title: input.pageTitle ?? '' }, input.boardId)
    }
    if (input.kind === 'url') return add({ type: 'link', ...shared, url: input.url, title: input.pageTitle ?? new URL(input.url).hostname, source: shared.source || new URL(input.url).hostname.replace(/^www\./, '') }, input.boardId)
    if (input.kind === 'text') return add({ type: 'note', ...shared, title: input.text.slice(0, 40), note: input.text }, input.boardId)
    return add({ type: 'music', ...shared, title: input.title, artist: input.artist, url: input.url ?? '' }, input.boardId)
  },
  async saveFiles(files, opts) {
    const saved: Item[] = []
    for (const file of files) {
      const picture = await pictureOf(file)
      saved.push(add({ type: 'image', title: file.name.replace(/\.[^.]+$/, ''), note: opts?.note ?? '', image: picture.src, thumb: picture.src, width: picture.width, height: picture.height }, opts?.boardId))
    }
    return saved
  },
  async update(id, patch) {
    items = items.map(item => item.id === id ? { ...item, ...patch } : item)
    changed()
    return find(id)!
  },
  async moveToBin(ids) {
    binned = [...binned, ...items.filter(item => ids.includes(item.id))]
    items = items.filter(item => !ids.includes(item.id))
    changed()
  },
  async restoreFromBin(ids) {
    items = [...items, ...binned.filter(item => ids.includes(item.id))].sort((a, b) => b.createdAt - a.createdAt)
    binned = binned.filter(item => !ids.includes(item.id))
    changed()
  },
  async retryAi(id) {
    items = items.map(item => item.id === id ? { ...item, ai: 'pending', aiError: '' } : item)
    changed()
    void wait(1500).then(() => {
      items = items.map(item => item.id === id ? { ...item, ai: 'ready', aiSummary: 'A sandstone tower lit by low evening sun.' } : item)
      changed()
    })
  },

  async boards() { return boardRecords.map(boardSummary) },
  async board(id): Promise<BoardDetail | null> {
    const record = boardRecords.find(board => board.id === id)
    if (!record) return null
    const placements = record.placements.filter(p => find(p.itemId))
    return { ...boardSummary(record), items: placements.map(p => find(p.itemId)!), placements: placements.map(p => ({ ...p })) }
  },
  async createBoard(name, itemIds = []) {
    const record = makeBoard(name, itemIds)
    changed()
    return boardSummary(record)
  },
  async renameBoard(id, name) {
    const record = boardRecords.find(board => board.id === id)
    if (record) record.name = name
    changed()
  },
  async deleteBoardKeepingItems(id) {
    const index = boardRecords.findIndex(board => board.id === id)
    if (index >= 0) boardRecords.splice(index, 1)
    syncBoardIds()
    changed()
  },
  async addToBoard(boardId, itemIds) {
    const record = boardRecords.find(board => board.id === boardId)
    if (!record) return
    const fresh = itemIds.filter(id => !record.placements.some(p => p.itemId === id)).map(find).filter((item): item is Item => !!item)
    record.placements = placeAfter(record.placements, fresh)
    syncBoardIds()
    changed()
  },
  async removeFromBoard(boardId, itemIds) {
    const record = boardRecords.find(board => board.id === boardId)
    if (!record) return
    record.placements = record.placements.filter(p => !itemIds.includes(p.itemId))
    syncBoardIds()
    changed()
  },
  async setPlacements(boardId, placements) {
    const record = boardRecords.find(board => board.id === boardId)
    if (record) record.placements = placements.map(p => ({ ...p }))
  },
  async exportBoard(name, png) {
    Object.assign(window, { __crumbsExport: { name, bytes: png.length } })
    return 'saved'
  },

  async settings() { return settings },
  async updateSettings(patch) {
    const { aiKey, ...rest } = patch
    settings = { ...settings, ...rest, hasKey: aiKey === undefined ? settings.hasKey : aiKey.length > 0 }
    const provider = settings.aiProvider
    settings.aiAccountName = settings.aiAccess === 'account' && (provider === 'openai' || provider === 'openrouter') && signedIn.has(provider) ? ACCOUNT : ''
    return settings
  },
  async signInToAi(provider) {
    stopSignIn?.()
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const timer = setTimeout(resolve, 2500)
    stopSignIn = () => { clearTimeout(timer); reject(new Error('Sign-in was cancelled.')) }
    await promise.finally(() => { stopSignIn = null })
    if (scenario.has('signinfail')) throw new Error('Sign-in was cancelled in the browser, so nothing is connected yet.')
    signedIn.add(provider)
    settings = { ...settings, aiProvider: provider, aiAccess: 'account', aiAccountName: ACCOUNT }
    return settings
  },
  async cancelAiSignIn() { stopSignIn?.() },
  async signOutOfAi(provider) {
    signedIn.delete(provider)
    if (settings.aiProvider === provider) settings = { ...settings, aiAccountName: '' }
    return settings
  },
  async checkAiConnection() {
    await wait(600)
    if (settings.aiAccess === 'account' && settings.aiAccountName) return scenario.has('limit') ? { ok: false, error: 'Usage limit reached.' } : { ok: true }
    return settings.hasKey ? { ok: true } : { ok: false, error: 'No key yet. Paste your key above and check again.' }
  },
  async screenPermission(): Promise<PermissionState> { return scenario.has('denied') ? 'denied' : 'granted' },
  async openScreenPermissionSettings() {},

  async openUrl(url) { Object.assign(window, { __crumbsOpened: url }) },
  async copyImage() {},
  startDrag() {},

  onLibraryChange(cb) { listeners.add(cb); return () => { listeners.delete(cb) } },
  onNavigateRequest(cb) { navigateListeners.add(cb); return () => { navigateListeners.delete(cb) } },

  capture: {
    open() {
      const picture = art.pattern(['#f2efe9', '#274690', '#f18f01', '#c73e1d', '#1b1b1e'], 21)
      add({ type: 'image', title: 'Screen capture', image: picture.src, thumb: picture.src, width: picture.width, height: picture.height, colorsByDominance: picture.colors as HexColor[] })
    }
  } as CaptureApi
}

window.crumbs = api

const lights = document.createElement('div')
lights.setAttribute('aria-hidden', 'true')
lights.style.cssText = 'position:fixed;left:20px;top:20px;display:flex;gap:8px;z-index:2147483647;pointer-events:none'
for (const color of ['#ff5f57', '#febc2e', '#28c840']) {
  const light = document.createElement('span')
  light.style.cssText = `width:12px;height:12px;border-radius:50%;background:${color}`
  lights.append(light)
}
if (api.platform === 'darwin') document.body.append(lights)
document.documentElement.dataset.fakeDesktop = ''
