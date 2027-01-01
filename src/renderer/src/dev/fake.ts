import type { AgentActivity, AgentConnection, Answer, Board, BoardDetail, BrowserFound, ComponentDetails, CrumbsApi, ExtensionStatus, HexColor, Item, ItemType, Page, PermissionState, Placement, Query, SaveInput, ScreenshotStatus, Settings, Style, StyleSuggestion } from '@shared/types'
import type { CaptureApi } from '@shared/capture'
import { commentsIn, type Markup } from '@shared/marks'
import { providerPresets, type SignInProvider } from '@shared/providers'
import { readSound, readVideo } from '@shared/media-details'
import { finishWebm } from '@/capture/webm'
import * as art from './art'
import { PRACTICE } from '@/tutorial/practice'
import { fakeCapture } from './fakeCapture'
import { makeFakeChat } from './fakeChat'
import { makeFakeUpdates } from './fakeUpdates'

type Seed = Partial<Item> & { id: string; title: string; type?: ItemType; picture?: art.Art | art.Clip; bars?: number[]; seconds?: number; morePages?: art.Art[] }

const HOUR = 3600_000
const DAY = 24 * HOUR
const params = new URLSearchParams(location.search)
const scenario = new Set((params.get('fake') ?? '').split(',').filter(Boolean))
const repeat = Number(params.get('n') ?? 0)
const platform = (params.get('platform') as CrumbsApi['platform'] | null) ?? 'darwin'

const COOL = ['#e6eaf0', '#7f9cf5', '#b9a6f2', '#b7bfce', '#59647d'] as const
const PEACH = ['#efe8e2', '#f6a57c', '#ef7fa4', '#cdc2b8', '#7b675d'] as const
const MINT = ['#e3eeea', '#5fcfb0', '#7fb1f2', '#b6c9c1', '#4d6a62'] as const
const LOUD = ['#f4f1ea', '#ffdd00', '#ff3b1f', '#1f3dff', '#0a0a0a'] as const
const RAW = ['#ffffff', '#ff3b1f', '#1f3dff', '#ffdd00', '#0a0a0a'] as const
const POCKET = ['#f4f5f0', '#1f6f5b', '#dfe7e1', '#cfd6d0', '#16201c'] as const
const PERCH = ['#15181b', '#e8d28a', '#a9d8b8', '#d8b4e8', '#f4f4f1'] as const

function wave(seed: number, shape: (at: number) => number): number[] {
  let state = seed * 2654435761 % 4294967296
  return Array.from({ length: 72 }, (_, index) => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return Math.min(1, Math.max(0.06, shape(index / 71) * (0.55 + 0.45 * state / 4294967296)))
  })
}

const followComponent: ComponentDetails = {
  name: 'Card',
  html: '<section class="card"><h2>Who to follow</h2></section>',
  css: 'background: #15181b;\ncolor: #e7e9ea;\nfont: 400 15px/22px Inter;\nborder-radius: 16px;\npadding: 16px;\ngap: 16px;',
  fonts: [{ family: 'Inter', weight: 'Extrabold', sizePx: 19 }, { family: 'Inter', weight: 'Semibold', sizePx: 14 }, { family: 'Inter', weight: 'Bold', sizePx: 15 }, { family: 'Inter', weight: 'Regular', sizePx: 15 }],
  spacing: [{ label: 'Padding', value: '16px' }, { label: 'Gap', value: '16px' }, { label: 'Radius', value: '16px' }],
  svg: ''
}

const seeds: Seed[] = [
  { id: 'player', title: 'Music player with soft keys', picture: art.soft(COOL, 'player'), source: 'Dribbble', url: 'https://dribbble.com/shots/25110482', tags: ['ui', 'soft', 'music', 'mobile'], note: 'The play button looks wet. Try this for the timer.', aiSummary: 'A music player pressed out of one pale surface, with a glossy blue play button and a raised disc.', styleIds: ['liquid'] },
  { id: 'desk', title: 'Desk tour, morning light', picture: art.clip(['#ead9c3', '#c8553d', '#e0a43a', '#a57b55', '#2a2622'], 'desk'), source: 'YouTube', url: 'https://www.youtube.com/watch?v=d3skT0ur', tags: ['office', 'warm', 'desk'], note: 'Lamp and plant on the left, screen in the middle.', aiSummary: 'A slow pan over a wooden desk with a monitor, an arc lamp and a plant as sunlight crosses the wall.' },
  { id: 'no-soft', title: 'Open studio poster', picture: art.brutal(LOUD, 'poster', ['NO', 'SOFT', 'EDGES']), source: 'Are.na', url: 'https://www.are.na/block/3100457', tags: ['poster', 'typography', 'brutalist'], aiSummary: 'A yellow poster filled edge to edge with three stacked words in heavy black type and one red band.', styleIds: ['brutalism'] },
  { id: 'sofa', title: 'Living room with rust sofa', picture: art.interior(['#e9dfd0', '#b5532e', '#e0a43a', '#a57b55', '#2a2622']), source: 'Pinterest', url: 'https://www.pinterest.com/pin/61220876', tags: ['interior', 'warm', 'office'], note: 'Rust and ochre for the office corner?', aiSummary: 'A warm living room with a rust sofa, an ochre cushion, an arc floor lamp and a framed abstract print.' },
  { id: 'rain', type: 'music', title: 'Rain on a tin roof', bars: wave(3, at => 0.55 + 0.4 * Math.sin(at * 9) ** 2), seconds: 18, source: 'Maren Okafor', url: 'https://marenokafor.studio/sounds/rain-on-a-tin-roof', tags: ['rain', 'metallic', 'calm'], note: 'Under the intro of Low Tide?', aiSummary: 'Steady rain drumming on thin metal, close and bright, with a low rumble underneath and no voices.' },
  { id: 'low-tide', type: 'music', title: 'Low Tide', artist: 'Marlowe Kite', picture: art.album(['#12263a', '#f4d35e', '#ee964b', '#f95738', '#0d1b2a'], 'sun'), source: 'Spotify', url: 'https://open.spotify.com/track/4f1LowTide', tags: ['ambient', 'evening'], aiSummary: 'A slow ambient track. The cover shows a yellow sun sinking behind navy stripes.' },
  { id: 'dial', title: 'Thermostat dial', picture: art.soft(PEACH, 'dial'), source: 'Dribbble', url: 'https://dribbble.com/shots/24877105', tags: ['ui', 'soft', 'smart home'], aiSummary: 'A round thermostat dial raised from a cream surface with a glossy peach ring.', styleIds: ['liquid'] },
  { id: 'budget', title: 'Budgeting app, home screen', picture: art.phone(['#111418', '#b8f2a6', '#3d4a5c', '#f2c57c', '#f3f4f6'], 'This month'), source: 'Mobbin', url: 'https://mobbin.com/screens/9127', tags: ['mobile', 'ui', 'dark'], aiSummary: 'A dark budgeting screen with a green summary card and a floating tab bar.' },
  { id: 'rule', type: 'note', title: 'Studio rule', note: 'Pick two typefaces and one accent, then stop. Everything else comes from spacing.', tags: ['principles'] },
  { id: 'glass', title: 'Glass cards over colour', picture: art.soft(COOL, 'glass'), source: 'Behance', url: 'https://www.behance.net/gallery/201338', tags: ['ui', 'glass', 'soft'], aiSummary: 'Frosted glass cards and a glass tab bar floating over blurred blue and violet, with two glossy drops.', styleIds: ['liquid'] },
  { id: 'index', title: 'Studio site with a loud index', picture: art.brutal(RAW, 'site', ['WE', 'MAKE', 'NOISE']), source: 'Land-book', url: 'https://land-book.com/websites/52390', tags: ['web', 'typography', 'brutalist'], aiSummary: 'A website split by thick black rules, with a three line headline, a blue block of links and a yellow button.', styleIds: ['brutalism'] },
  { id: 'vases', title: 'Three vases in terracotta and sage', picture: art.stillLife(['#ece4d8', '#c2643c', '#8a9a7b', '#e3b9a0', '#b89b7c']), source: 'Pinterest', url: 'https://www.pinterest.com/pin/88213307', tags: ['ceramics', 'warm', 'office'], aiSummary: 'Three hand thrown vases in terracotta, sage and blush on a wooden table.' },
  { id: 'press', title: 'Liquid button, press and release', picture: art.clip(MINT, 'liquid'), source: 'Dribbble', url: 'https://dribbble.com/shots/25230911', tags: ['ui', 'soft', 'motion'], aiSummary: 'A looping clip of a glossy mint drop stretching inside a pressed dish.', styleIds: ['liquid'] },
  { id: 'clay', title: 'Ceramics fair poster', picture: art.poster(['#efe6d5', '#e2512d', '#1f3a5f', '#f2b632', '#1a1a1a'], 'Clay and fire', 'Lisbon ceramics fair, May 9 to 12'), source: 'Are.na', url: 'https://www.are.na/block/2291873', tags: ['poster', 'typography'], note: 'Love the oversized circle against the tilted bars.', aiSummary: 'A Swiss style event poster with a large red circle, tilted navy and yellow bars and heavy sans serif type on cream.' },
  { id: 'keys', title: 'Soft keypad', picture: art.soft(MINT, 'keys'), source: 'Mobbin', url: 'https://mobbin.com/screens/10422', tags: ['ui', 'soft', 'mobile'], aiSummary: 'A keypad of raised mint keys, one pressed in and one filled with glossy colour.', styleIds: ['liquid'] },
  { id: 'radiator', type: 'music', title: 'Radiator ticking in an empty office', bars: wave(8, at => 0.12 + 0.85 * Math.max(0, Math.sin(at * 44)) ** 6), seconds: 11, source: 'Freesound', url: 'https://freesound.org/s/718204', tags: ['office', 'ticking', 'quiet'], aiSummary: 'Slow metallic ticks in a quiet room, evenly spaced, with a faint hum between them.' },
  { id: 'grid', type: 'link', title: 'The grid system that built Swiss design', url: 'https://www.eyemagazine.com/feature/article/the-grid', source: 'Eye Magazine', tags: ['typography', 'history'], aiSummary: 'An essay on how modular grids shaped post war Swiss posters and still inform interface layout today.' },
  { id: 'stack', title: 'Type stack, volume three', picture: art.brutal(['#f4f1ea', '#ff3b1f', '#1f3dff', '#ffdd00', '#0a0a0a'], 'stack', ['RAW', 'LOUD', 'FLAT']), source: 'Savee', url: 'https://savee.it/i/br7k2', tags: ['poster', 'typography', 'brutalist'], aiSummary: 'Four rows of stretched black type on red, alternating filled and outlined, with a tilted label.', styleIds: ['brutalism'] },
  { id: 'paper-rooms', type: 'music', title: 'Paper Rooms', artist: 'Ines Valdor', picture: art.album(['#f1e4d3', '#d1495b', '#00798c', '#edae49', '#30323d'], 'rings'), source: 'Apple Music', url: 'https://music.apple.com/album/paper-rooms/1700', tags: ['jazz', 'focus'], aiSummary: 'A warm jazz record. Concentric rings in red, teal and amber on the cover.' },
  { id: 'toggles', title: 'Settings with soft switches', picture: art.soft(COOL, 'toggles'), source: 'Dribbble', url: 'https://dribbble.com/shots/24990317', tags: ['ui', 'soft', 'settings'], aiSummary: 'A raised settings card with three switches sunk into the surface, two filled with glossy blue.', styleIds: ['liquid'] },
  { id: 'bedroom', title: 'Bedroom in sage and linen', picture: art.interior(['#dfe3d6', '#7d8f77', '#d9b08c', '#bfa27e', '#2b2d28']), source: 'Instagram', url: 'https://www.instagram.com/p/C9sagebedroom', tags: ['interior', 'warm', 'office'], aiSummary: 'A calm room in sage green and linen tones with soft daylight from the window.' },
  { id: 'kinetic', title: 'Kinetic type loop', picture: art.clip(['#f4f1ea', '#ffdd00', '#ff3b1f', '#1f3dff', '#0a0a0a'], 'type'), source: 'Instagram', url: 'https://www.instagram.com/p/DAkinetic', tags: ['typography', 'motion', 'brutalist'], aiSummary: 'Rows of heavy capitals sliding past each other in opposite directions on black, with one yellow band.', styleIds: ['brutalism'] },
  { id: 'drops', title: 'Glossy drops in a dish', picture: art.soft(PEACH, 'drops'), source: 'Behance', url: 'https://www.behance.net/gallery/203871', tags: ['3d', 'soft', 'glass'], aiSummary: 'Glossy peach and pink drops resting in a dish pressed into a cream surface.', styleIds: ['liquid'] },
  { id: 'dashboard', title: 'Analytics dashboard with soft cards', picture: art.dashboard(['#f6f5f2', '#3d5afe', '#ff8a5b', '#17b890', '#1b1c1f']), source: 'Dribbble', url: 'https://dribbble.com/shots/24418830', tags: ['dashboard', 'ui', 'office'], aiSummary: 'A light analytics dashboard with a sidebar, three summary cards, a two line chart and a compact table.' },
  { id: 'timetable', title: 'Festival timetable', picture: art.brutal(LOUD, 'table', ['TIMETABLE', 'TALKS', 'PRINT']), source: 'Fonts In Use', url: 'https://fontsinuse.com/uses/61877', tags: ['typography', 'layout', 'brutalist'], aiSummary: 'A timetable set in heavy capitals between thick black rules, with one row filled yellow.', styleIds: ['brutalism'] },
  { id: 'icons', title: 'Glass app icons', picture: art.soft(COOL, 'icons'), source: 'Dribbble', url: 'https://dribbble.com/shots/25301764', tags: ['icons', 'soft', 'glass'], aiSummary: 'Nine raised app icons on pale grey, each holding a glossy blue and violet symbol.', styleIds: ['liquid'] },
  { id: 'field-guide', type: 'link', title: 'A field guide to colour in interiors', url: 'https://www.apartamentomagazine.com/stories/colour-field-guide', source: 'Apartamento', tags: ['interior', 'colour', 'office'], aiSummary: 'Practical notes on choosing wall colours from the light a room gets, with examples from six homes.' },
  { id: 'tower', title: 'Tower at golden hour', picture: art.architecture(['#f6d9b0', '#e9c8a0', '#c98f63', '#8c5a3c', '#3b2a20'], 11), source: 'Instagram', url: 'https://www.instagram.com/p/C6goldentower', tags: ['architecture', 'warm'], aiSummary: 'A sandstone tower lit by low evening sun.' },
  { id: 'flyer', title: 'Flyer with hard shadows', picture: art.brutal(['#d9d9d4', '#ffdd00', '#1f3dff', '#ffffff', '#0a0a0a'], 'flyer', ['ZINE', 'FAIR', 'TODAY']), source: 'Are.na', url: 'https://www.are.na/block/3204418', tags: ['poster', 'print', 'brutalist'], aiSummary: 'A grey flyer of boxed words with solid black offset shadows, a yellow starburst and a thick arrow.', styleIds: ['brutalism'] },
  { id: 'pencil', type: 'music', title: 'Pencil on rough paper', bars: wave(5, at => 0.25 + 0.7 * Math.abs(Math.sin(at * 17)) * (1 - at * 0.4)), seconds: 9, source: 'Freesound', url: 'https://freesound.org/s/702911', tags: ['scratchy', 'dry', 'close'], aiSummary: 'Short dry pencil strokes recorded close up, each one fading into paper grain.' },
  { id: 'specimen', title: 'Serif specimen for a wine label', picture: art.specimen(['#f3efe6', '#7a1f2b', '#c9a227', '#1f2a44', '#141414'], 'Rg', 'Canela Deck, regular'), source: 'Fonts In Use', url: 'https://fontsinuse.com/uses/52110', tags: ['typography', 'serif', 'branding'], aiSummary: 'A type specimen showing two large serif letters with the alphabet and numerals below.' },
  { id: 'hills', title: 'Dusk over layered hills', picture: art.landscape(['#f2c9a1', '#f08a5d', '#b83b5e', '#6a2c70', '#2d1b3d']), source: 'Unsplash', url: 'https://unsplash.com/photos/dusk-hills', tags: ['landscape', 'sunset', 'warm'], aiSummary: 'Layered hills at dusk, moving from peach sky through coral to deep plum in the foreground.' },
  { id: 'names', type: 'note', title: 'Names for the album', note: 'Low Tide, Paper Rooms, Salt Flat, The Long Yes', tags: ['naming'] },
  { id: 'motorway', type: 'music', title: 'Glass Motorway', artist: 'North Avenue', picture: art.album(['#101010', '#ff3366', '#20a4f3', '#f6f7eb', '#f6f7eb'], 'waves', 4), source: 'YouTube', url: 'https://www.youtube.com/watch?v=gl4ssM0t0r', tags: ['synth', 'night drive'], aiSummary: 'A synth track with a driving beat. Bright waves on black on the cover.' },
  { id: 'housing', title: 'Concrete housing block, morning light', picture: art.architecture(['#cfe3ee', '#e8e2d6', '#c9b79c', '#9f9282', '#2a2c33']), source: 'Instagram', url: 'https://www.instagram.com/p/C8archblock', tags: ['architecture', 'facade'], aiSummary: 'Pale concrete housing blocks with a regular window grid under a clear blue sky.' },
  { id: 'landing', title: 'Landing page with serif headline', picture: art.landing(['#f7f4ee', '#ff5c39', '#cfe0d4', '#27403a', '#161616'], ['Slow tools', 'for fast teams']), source: 'Land-book', url: 'https://land-book.com/websites/41102', tags: ['web', 'serif'], aiSummary: 'A website hero with a two line serif headline, one orange button and a soft green illustration block.' },
  { id: 'oliva', title: 'Olive oil bottle with paper label', picture: art.packaging(['#e8e4d9', '#59663a', '#d98f2b', '#cdbfa3', '#20241a'], 'Oliva'), source: 'Instagram', url: 'https://www.instagram.com/p/C7packoliva', tags: ['packaging', 'serif'], aiSummary: 'A dark green bottle with a cream paper label set in a serif face.' }
]

const extraSeeds: Seed[] = [
  { id: 'follow', type: 'component', title: 'Card from Perch', picture: art.followCard(PERCH), source: 'perch.example', url: 'https://perch.example/home', tags: ['ui', 'dark', 'social'], aiSummary: 'A dark card listing three people to follow, each with initials, a handle and a pale pill button.', component: followComponent },
  { id: 'joining', title: 'Joining Pocketful', picture: art.flowScreen(POCKET, 0), morePages: [art.flowScreen(POCKET, 1), art.flowScreen(POCKET, 2)], source: 'pocketful.example', url: 'https://pocketful.example/join', tags: ['web', 'onboarding'], aiSummary: 'Three screens of signing up: account, plan, welcome.' },
  { id: 'palette', type: 'colour', title: '#C2643C, #8A9A7B, #E3B9A0, #ECE4D8', picture: art.swatch(['#c2643c', '#8a9a7b', '#e3b9a0', '#ece4d8']), tags: ['warm', 'office'] },
  { id: 'brief', type: 'file', title: 'Office refresh brief.pdf', fileName: 'Office refresh brief.pdf', mime: 'application/pdf', sizeBytes: 482_113, tags: ['office'], aiSummary: 'A two page brief for the office corner: budget, colours and a list of things to keep.' },
  { id: 'typeface', type: 'file', title: 'CanelaDeck-Regular.otf', fileName: 'CanelaDeck-Regular.otf', mime: 'font/otf', sizeBytes: 96_340, tags: ['typography', 'serif'] },
  { id: 'reading', title: '', picture: art.phone(['#fbf7ef', '#274c43', '#e9b872', '#d96c4a', '#1d2a26'], 'Good evening'), source: 'Mobbin', url: 'https://mobbin.com/screens/8840', ai: 'pending' },
  { id: 'unread', title: 'Film night poster', picture: art.poster(['#16213e', '#e94560', '#f5c26b', '#0f3460', '#f4f1e8'], 'Night bus', 'Open air cinema, every Friday in July'), source: 'Pinterest', url: 'https://www.pinterest.com/pin/40028811', ai: 'failed', aiError: 'Your OpenAI key was not accepted. Paste a new key in Settings, then try again.' }
]

const binnedSeeds: Seed[] = [
  { id: 'tiles', title: 'Quarter circle tile pattern', picture: art.pattern(['#f7f1e5', '#e4572e', '#17bebb', '#ffc914', '#2e282a']), source: 'Are.na', tags: ['pattern'] },
  { id: 'coast', title: 'Coastal hills in blue', picture: art.landscape(['#dcecf2', '#f7d08a', '#7fb7be', '#3a7ca5', '#16425b']), source: 'Unsplash', tags: ['landscape'] }
]

function soundFile(bars: number[], seconds: number): string {
  const rate = 8000, count = Math.round(seconds * rate)
  const bytes = new DataView(new ArrayBuffer(44 + count * 2))
  const text = (at: number, value: string) => [...value].forEach((letter, index) => bytes.setUint8(at + index, letter.charCodeAt(0)))
  text(0, 'RIFF'); bytes.setUint32(4, 36 + count * 2, true); text(8, 'WAVEfmt '); bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 1, true)
  bytes.setUint32(24, rate, true); bytes.setUint32(28, rate * 2, true); bytes.setUint16(32, 2, true); bytes.setUint16(34, 16, true); text(36, 'data'); bytes.setUint32(40, count * 2, true)
  let state = 7, low = 0
  for (let index = 0; index < count; index++) {
    state = (state * 1664525 + 1013904223) % 4294967296
    low += (state / 4294967296 - 0.5 - low) * 0.25
    const level = bars[Math.min(bars.length - 1, Math.floor(index / count * bars.length))]
    bytes.setInt16(44 + index * 2, Math.round(low * level * 20000), true)
  }
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
}

async function recordClip(still: art.Art, ms: number): Promise<{ src: string; durationMs: number }> {
  const picture = new Image()
  picture.src = still.src
  await picture.decode()
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = Math.round(480 * still.height / still.width / 2) * 2
  const context = canvas.getContext('2d')!
  const draw = (at: number) => {
    context.drawImage(picture, 0, 0, canvas.width, canvas.height)
    context.fillStyle = 'rgba(255, 255, 255, .28)'
    context.beginPath()
    const x = (at * 1.4 - 0.2) * canvas.width
    context.moveTo(x, 0); context.lineTo(x + canvas.width * 0.22, 0); context.lineTo(x + canvas.width * 0.08, canvas.height); context.lineTo(x - canvas.width * 0.14, canvas.height)
    context.fill()
  }
  draw(0)
  const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' })
  const chunks: Blob[] = []
  recorder.ondataavailable = event => { chunks.push(event.data) }
  const stopped = Promise.withResolvers<void>()
  const drawn = Promise.withResolvers<void>()
  recorder.onstop = () => stopped.resolve()
  recorder.start()
  const started = performance.now()
  const timer = setInterval(() => {
    const at = (performance.now() - started) / ms
    draw(Math.min(1, at))
    if (at >= 1) { clearInterval(timer); drawn.resolve() }
  }, 33)
  await drawn.promise
  recorder.stop()
  await stopped.promise
  const finished = finishWebm(new Uint8Array(await new Blob(chunks).arrayBuffer()))
  return { src: URL.createObjectURL(new Blob([finished.bytes], { type: 'video/webm' })), durationMs: finished.durationMs }
}

const clips = new Map<string, { src: string; durationMs: number }>()
if (!scenario.has('empty')) {
  await Promise.all(seeds.filter(seed => seed.picture && 'playing' in seed.picture).map(async seed => {
    const clip = await recordClip(seed.picture!, 1600).catch(() => null)
    if (clip) clips.set(seed.id, clip)
  }))
}

const page = (picture: art.Art): Page => ({ image: picture.src, thumb: picture.src, width: picture.width, height: picture.height })

function toItem(seed: Seed, index: number): Item {
  const { picture, bars, seconds, morePages, ...rest } = seed
  const clip = clips.get(seed.id)
  const video = !!picture && 'playing' in picture
  return {
    note: '', aiSummary: '', readableText: '', soundWords: [], tags: [], url: '', source: '', artist: '', aiError: '', boardIds: [], styleIds: [],
    colorsByDominance: picture ? [...picture.colors] : [],
    image: picture?.src ?? '', thumb: picture?.src ?? '', width: picture?.width ?? 0, height: picture?.height ?? 0,
    createdAt: Date.now() - index * 7 * HOUR, ai: 'ready',
    media: bars ? soundFile(bars, seconds ?? 1) : clip?.src ?? '', mime: bars ? 'audio/wav' : video ? 'video/webm' : picture ? 'image/svg+xml' : '',
    fileName: '', sizeBytes: 0, durationMs: bars ? (seconds ?? 1) * 1000 : clip?.durationMs ?? 0, waveform: bars ?? [],
    pages: morePages?.map(page) ?? [], comments: [], component: null, isPrivate: false, hidesPart: false, isBeingMarked: false, hideNotice: null, binnedAt: null,
    ...rest,
    type: bars ? 'sound' : video ? 'video' : rest.type ?? 'image'
  }
}

const ordered = [...seeds.slice(0, 6), extraSeeds[0], ...seeds.slice(6, 12), extraSeeds[1], extraSeeds[2], ...seeds.slice(12, 18), extraSeeds[3], ...seeds.slice(18), ...extraSeeds.slice(4)]
let items: Item[] = scenario.has('empty') ? [] : ordered.map(toItem)
if (repeat > items.length) {
  const base = items
  items = Array.from({ length: repeat }, (_, index) => index < base.length ? base[index] : { ...base[index % base.length], id: `${base[index % base.length].id}-${index}`, createdAt: Date.now() - index * HOUR })
}
if (scenario.has('nokey')) items = items.map(item => ({ ...item, ai: 'off', aiError: '' }))
let binned: Item[] = scenario.has('empty') ? [] : binnedSeeds.map((seed, index) => ({ ...toItem(seed, index), binnedAt: Date.now() - (index + 2) * DAY }))

interface StyleRecord { id: string; name: string; description: string; colors: HexColor[] }
const LIQUID: StyleRecord = { id: 'liquid', name: 'Liquid neumorphism', description: 'Shapes look pressed out of one pale surface, lit from the top left with a white edge and a long soft shadow. The only colour sits in glossy, rounded drops that look wet.', colors: ['#e6eaf0', '#7f9cf5', '#b9a6f2', '#f6a57c', '#5fcfb0'] }
const BRUTALISM: StyleRecord = { id: 'brutalism', name: 'Brutalism', description: 'Heavy black capitals are stretched to fill the page and set between thick rules. Flat blocks of raw yellow, red and blue meet at hard edges, with solid offset shadows and nothing rounded.', colors: ['#0a0a0a', '#ffdd00', '#ff3b1f', '#1f3dff', '#f4f1ea'] }
let styleRecords: StyleRecord[] = scenario.has('empty') || scenario.has('nostyles') ? [] : scenario.has('liquid') ? [LIQUID, BRUTALISM] : [BRUTALISM]
const liquidIds = items.filter(item => item.styleIds.includes('liquid') && !item.id.includes('-')).map(item => item.id)
items = items.map(item => ({ ...item, styleIds: item.styleIds.filter(id => styleRecords.some(style => style.id === id)) }))
let declinedSuggestion: typeof openSuggestion = null
let openSuggestion: { id: string; name: string; description: string; colors: HexColor[]; itemIds: string[] } | null =
  scenario.has('empty') || scenario.has('liquid') || scenario.has('nosuggestion') ? null : { ...LIQUID, id: 'suggested-liquid', itemIds: [...liquidIds, 'dashboard'] }

const boardRecords: { id: string; name: string; createdAt: number; placements: Placement[] }[] = []
const listeners = new Set<() => void>()
const navigateListeners = new Set<Parameters<CrumbsApi['onNavigateRequest']>[0]>()
let counter = 1000

const ACCOUNT = 'ilse@example.com'
const signedIn = new Set<SignInProvider>(scenario.has('signedin') ? ['openai'] : [])
let stopSignIn: (() => void) | null = null
let permission: PermissionState = scenario.has('denied') ? 'denied' : scenario.has('permission') ? 'unknown' : platform === 'darwin' ? 'granted' : 'not-needed'

const unset = scenario.has('nokey') || scenario.has('setup')
let localReceived = 0
let localError = ''
let settings: Settings = {
  aiEnabled: !scenario.has('nokey'), aiProvider: scenario.has('private') ? 'private' : unset ? 'not-chosen' : 'openai', hasPrivateAi: scenario.has('private'),
  aiAccess: scenario.has('signedin') || scenario.has('signedout') ? 'account' : 'key', aiAccountName: scenario.has('signedin') ? ACCOUNT : '',
  aiBaseUrl: providerPresets.openai.baseUrl, aiModel: providerPresets.openai.model, embedModel: providerPresets.openai.embedModel,
  hasKey: !unset && !scenario.has('private') && !scenario.has('signedin') && !scenario.has('signedout'),
  shortcutCapture: 'CommandOrControl+Shift+1', shortcutSearch: 'Alt+Shift+F', shortcutCopied: 'CommandOrControl+Shift+2',
  showButton: true, playsSound: true, openAtLogin: false, agentCapture: false, sendsToAntigravity: false, agentAccess: scenario.has('agents') ? 'read' : 'off', hasFinishedSetup: !scenario.has('setup'), localSearch: scenario.has('localsearch') ? 'on' : 'off', theme: (params.get('theme') as Settings['theme'] | null) ?? 'system',
  addsScreenshots: scenario.has('screenshots'), trashesScreenshots: false
}

let screenshots: ScreenshotStatus = {
  folder: '/Users/ilse/Desktop', state: scenario.has('refused') ? 'refused' : 'ready', waiting: scenario.has('refused') ? 0 : 214, waitingBytes: scenario.has('refused') ? 0 : 214 * 1_900_000,
  isBringingIn: false, done: 0, total: 0, failed: 0
}

const home = platform === 'darwin' ? '/Users/ilse/Library/Application Support/Crumbs' : '/home/ilse/.config/Crumbs'
const extensionListeners = new Set<(status: ExtensionStatus) => void>()
const BROWSERS: Record<string, BrowserFound> = {
  chrome: { name: 'Google Chrome', kind: 'chromium', address: 'chrome://extensions', isLasting: true, isClosedOff: false },
  edge: { name: 'Microsoft Edge', kind: 'chromium', address: 'edge://extensions', isLasting: true, isClosedOff: false },
  arc: { name: 'Arc', kind: 'chromium', address: 'arc://extensions', isLasting: true, isClosedOff: false },
  firefox: { name: 'Firefox', kind: 'firefox', address: 'about:debugging#/runtime/this-firefox', isLasting: false, isClosedOff: false },
  signed: { name: 'Firefox', kind: 'firefox', address: 'about:addons', isLasting: true, isClosedOff: false },
  safari: { name: 'Safari', kind: 'safari', address: '', isLasting: false, isClosedOff: false },
  flatpak: { name: 'Brave', kind: 'chromium', address: '', isLasting: true, isClosedOff: true }
}
const browsersHere = (params.get('browsers') ?? 'chrome').split(',').flatMap(name => BROWSERS[name] ?? [])
const connectedHere = [{ browser: browsersHere[0]?.name ?? 'Google Chrome', canReadPages: !scenario.has('extensionblind') }]
let extension: ExtensionStatus = {
  isOn: scenario.has('extension'), isSupported: !scenario.has('noextension'), paths: { chromium: `${home}/browser-extension`, firefox: `${home}/browser-extension-firefox/crumbs.xpi`, safari: `${home}/browser-extension-safari` }, browsersFound: scenario.has('nobrowser') ? [] : browsersHere,
  connected: scenario.has('extension') ? connectedHere : []
}
let agentActivity: AgentActivity[] = scenario.has('agents') ? [
  { id: 'a3', agent: 'Claude Code', text: 'Added 6 things to Posters', at: Date.now() - 4 * 60_000, isUndone: false },
  { id: 'a2', agent: 'Codex', text: 'Saved Warm lamp study', at: Date.now() - 50 * 60_000, isUndone: true },
  { id: 'a1', agent: 'Antigravity', text: 'Moved 2 things to the bin', at: Date.now() - 26 * 3_600_000, isUndone: false }
] : []
let agents: AgentConnection = {
  claudeCommand: 'claude mcp add crumbs -- crumbs-agent', codexCommand: 'codex mcp add crumbs -- crumbs-agent', antigravityCommand: 'agy mcp add --type stdio crumbs crumbs-agent',
  config: JSON.stringify({ mcpServers: { crumbs: { command: 'crumbs-agent' } } }, null, 2),
  http: { isOn: false, address: 'http://192.168.1.24:4317/mcp', hasToken: false, problem: '' }
}

function wait(ms: number) {
  const { promise, resolve } = Promise.withResolvers<void>()
  setTimeout(resolve, ms)
  return promise
}
const changed = () => listeners.forEach(listener => listener())
const find = (id: string) => items.find(item => item.id === id)
const present = (item: Item | undefined): item is Item => !!item

function rgb(hex: string) {
  const value = parseInt(hex.slice(1), 16)
  return [value >> 16 & 255, value >> 8 & 255, value & 255]
}
function distance(a: string, b: string) {
  const [r1, g1, b1] = rgb(a), [r2, g2, b2] = rgb(b)
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2)
}
function matches(item: Item, text: string) {
  const haystack = [item.title, item.note, item.aiSummary, item.source, item.artist, item.fileName, ...item.tags].join(' ').toLowerCase()
  return text.toLowerCase().split(/\s+/).filter(Boolean).every(word => haystack.includes(word))
}

const COLUMN = 240, GAP = 24

function placeAfter(placements: Placement[], added: Item[]): Placement[] {
  const next = [...placements]
  const bottoms = [0, 1, 2, 3].map(column => next.reduce((lowest, p) => p.x < (column + 1) * (COLUMN + GAP) && p.x + p.w > column * (COLUMN + GAP) ? Math.max(lowest, p.y + p.h + GAP) : lowest, 0))
  let z = next.reduce((max, p) => Math.max(max, p.z), 0)
  for (const item of added) {
    const column = bottoms.indexOf(Math.min(...bottoms))
    const h = item.width ? Math.round(COLUMN * item.height / item.width) : 160
    next.push({ itemId: item.id, x: column * (COLUMN + GAP), y: bottoms[column], w: COLUMN, h, z: ++z })
    bottoms[column] += h + GAP
  }
  return next
}

function boardSummary(record: (typeof boardRecords)[number]): Board {
  const members = record.placements.map(p => find(p.itemId)).filter(present)
  return { id: record.id, name: record.name, createdAt: record.createdAt, count: members.length, covers: members.filter(item => item.thumb).slice(0, 4).map(item => item.thumb) }
}

function syncBoardIds() {
  items = items.map(item => {
    const boardIds = boardRecords.filter(record => record.placements.some(p => p.itemId === item.id)).map(record => record.id)
    return boardIds.join() === item.boardIds.join() ? item : { ...item, boardIds }
  })
}

const SCATTER: Record<string, [number, number, number]> = {
  sofa: [0, 40, 344], desk: [400, 0, 560], vases: [1010, 70, 300], 'paper-rooms': [1030, 430, 250],
  bedroom: [50, 530, 310], 'field-guide': [420, 370, 360], dashboard: [430, 620, 470], radiator: [950, 780, 380]
}

function makeBoard(name: string, ids: string[], scatter = false) {
  const record = { id: `b${++counter}`, name, createdAt: Date.now(), placements: [] as Placement[] }
  record.placements = placeAfter([], ids.map(find).filter(present))
  if (scatter) record.placements = record.placements.map((p, index) => {
    const spot = SCATTER[p.itemId]
    return spot ? { ...p, x: spot[0], y: spot[1], w: spot[2], h: Math.round(spot[2] * p.h / p.w) } : { ...p, x: (index % 3) * 420 + (index % 2) * 30, y: Math.floor(index / 3) * 360 + (index % 3) * 24 }
  })
  boardRecords.push(record)
  syncBoardIds()
  return record
}

if (items.length) {
  makeBoard('Office refresh', ['sofa', 'desk', 'vases', 'paper-rooms', 'bedroom', 'field-guide', 'dashboard', 'radiator'], true)
  makeBoard('Poster references', ['clay', 'no-soft', 'stack', 'specimen'], true)
  makeBoard('Album cover', ['low-tide', 'rain', 'hills', 'names', 'motorway'], true)
}

function styleSummary(record: StyleRecord): Style {
  const members = items.filter(item => item.styleIds.includes(record.id))
  return { ...record, count: members.length, covers: members.filter(item => item.thumb).slice(0, 4).map(item => item.thumb) }
}

function setStyle(styleId: string, ids: string[], on: boolean) {
  items = items.map(item => ids.includes(item.id) && item.styleIds.includes(styleId) !== on
    ? { ...item, styleIds: on ? [...item.styleIds, styleId] : item.styleIds.filter(id => id !== styleId) } : item)
}

function aiReady() {
  if (!settings.aiEnabled) return false
  return settings.aiProvider === 'private' || (settings.aiAccess === 'account' ? !!settings.aiAccountName : settings.hasKey)
}

function finishReading(id: string) {
  if (!aiReady() || find(id)?.isPrivate) return
  void wait(2200).then(() => {
    items = items.map(item => item.id === id && item.ai === 'pending' ? { ...item, ai: 'ready', title: item.title || 'Saved picture', aiSummary: 'Something you saved just now.', tags: item.tags.length ? item.tags : ['new'] } : item)
    changed()
  })
}

async function pictureOf(file: Blob) {
  const src = URL.createObjectURL(file)
  const image = new Image()
  image.src = src
  await image.decode().catch(() => undefined)
  return { image: src, thumb: src, width: image.naturalWidth || 800, height: image.naturalHeight || 600 }
}

function add(partial: Omit<Seed, 'id' | 'title'> & { type: ItemType; title?: string }, boardId?: string): Item {
  const item = toItem({ id: `n${++counter}`, title: '', ai: aiReady() && !partial.isPrivate ? 'pending' : 'off', ...partial }, 0)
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

interface FakeMarkup extends Markup { original: string }
const markups = new Map<string, FakeMarkup>()
const shownPage = (id: string, page: number): Page => page ? find(id)!.pages[page - 1] : find(id)!
const markupOf = (id: string, page: number): FakeMarkup => markups.get(`${id}:${page}`) ?? { problem: '', revision: 0, marks: [], original: shownPage(id, page).image }

const blobOf = (bytes: Uint8Array, type = '') => new Blob([bytes as BlobPart], { type })

const fakeChat = makeFakeChat({
  scenario, aiReady, changed, matches,
  items: () => items,
  makeBoard: (name, ids) => makeBoard(name, ids).id,
  removeBoard(id) {
    boardRecords.splice(boardRecords.findIndex(record => record.id === id), 1)
    syncBoardIds()
  },
  nameOf: about => (about.kind === 'board' ? boardRecords : styleRecords).find(entry => entry.id === about.id)?.name
})

const api: CrumbsApi = {
  platform,

  async query(q: Query) {
    let found = q.isInBin ? binned : items
    if (q.boardId) found = found.filter(item => item.boardIds.includes(q.boardId!))
    if (q.styleId) found = found.filter(item => item.styleIds.includes(q.styleId!))
    if (q.type) found = found.filter(item => item.type === q.type)
    if (q.types?.length) found = found.filter(item => q.types!.includes(item.type))
    if (q.tag) found = found.filter(item => item.tags.includes(q.tag!))
    if (q.text) found = found.filter(item => matches(item, q.text!))
    if (q.nearColor) found = found.filter(item => item.colorsByDominance.slice(0, 4).some(color => distance(color, q.nearColor!) < 90))
    const offset = q.offset ?? 0
    return { items: found.slice(offset, offset + (q.limit ?? found.length)), total: found.length, reasons: {}, isPending: false }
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
    const words = question.toLowerCase().split(/\W+/).filter(word => word.length > 2 && !['what', 'which', 'have', 'saved', 'the', 'for', 'show', 'did', 'that', 'with', 'about', 'ideas', 'any', 'keep', 'saving', 'colours'].includes(word))
    const based = items.filter(item => words.some(word => matches(item, word))).slice(0, 6)
    if (!based.length) return { text: 'Nothing you have saved covers that yet.', items: [] }
    return { text: 'Rust, ochre and sage. The rust sofa and the terracotta vases carry the warm side, and the sage bedroom is the calm one you keep pairing with them.', items: based }
  },
  ...fakeChat,
  ...makeFakeUpdates(scenario),
  async mostUsedTags(limit = 12) {
    const counts = new Map<string, number>()
    for (const item of items) for (const tag of item.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count).slice(0, limit)
  },

  async save(input: SaveInput) {
    const shared = { note: input.note ?? '', source: input.source ?? '', url: input.pageUrl ?? '', title: input.title ?? input.pageTitle ?? '', isPrivate: input.isPrivate ?? false }
    switch (input.kind) {
      case 'image': return add({ type: 'image', ...shared, ...(await pictureOf(blobOf(input.bytes))) }, input.boardId)
      case 'component': return add({ type: 'component', ...shared, title: shared.title || input.component.name, component: input.component, ...(await pictureOf(blobOf(input.bytes))) }, input.boardId)
      case 'video': return add({ type: 'video', ...shared, ...(await pictureOf(blobOf(input.poster))), width: input.width, height: input.height, media: URL.createObjectURL(blobOf(input.bytes, input.mime)), mime: input.mime, durationMs: input.durationMs, sizeBytes: input.bytes.length }, input.boardId)
      case 'sound': return add({ type: 'sound', ...shared, title: shared.title || 'Sound', media: URL.createObjectURL(blobOf(input.bytes, input.mime)), mime: input.mime, durationMs: input.durationMs, waveform: input.waveform, sizeBytes: input.bytes.length }, input.boardId)
      case 'colour': return add({ type: 'colour', ...shared, title: input.colors.map(color => color.toUpperCase()).join(', '), picture: art.swatch(input.colors) }, input.boardId)
      case 'file': return add({ type: 'file', ...shared, title: input.name, fileName: input.name, mime: input.mime, sizeBytes: input.bytes.length, media: URL.createObjectURL(blobOf(input.bytes, input.mime)) }, input.boardId)
      case 'url': return add({ type: 'link', ...shared, url: input.url, title: shared.title || new URL(input.url).hostname, source: shared.source || new URL(input.url).hostname.replace(/^www\./, '') }, input.boardId)
      case 'text': return add({ type: 'note', ...shared, title: input.text.slice(0, 40), note: input.text }, input.boardId)
      case 'music': return add({ type: 'music', ...shared, title: input.title, artist: input.artist, url: input.url ?? '' }, input.boardId)
    }
  },
  async saveFiles(files, opts) {
    const saved: Item[] = []
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const pageTitle = file.name.replace(/\.[^.]+$/, '')
      if (/^image\/(png|jpeg|gif|webp)$/.test(file.type)) saved.push(await api.save({ kind: 'image', bytes, pageTitle, ...opts }))
      else if (file.type.startsWith('video/')) saved.push(await api.save({ kind: 'video', bytes, mime: file.type, pageTitle, ...(await readVideo(file)), ...opts }))
      else if (file.type.startsWith('audio/')) saved.push(await api.save({ kind: 'sound', bytes, mime: file.type, pageTitle, ...(await readSound(file)), ...opts }))
      else saved.push(await api.save({ kind: 'file', bytes, name: file.name, mime: file.type, ...opts }))
    }
    return saved
  },
  async update(id, { tagChange: { add = [], remove = [] } = {}, ...patch }) {
    items = items.map(item => item.id === id ? { ...item, tags: [...new Set([...item.tags, ...add])].filter(tag => !remove.includes(tag)), ...patch, ...(patch.isPrivate ? { ai: 'off' as const } : {}) } : item)
    changed()
    return find(id)!
  },
  async moveToBin(ids) {
    binned = [...items.filter(item => ids.includes(item.id)).map(item => ({ ...item, binnedAt: Date.now() })), ...binned]
    items = items.filter(item => !ids.includes(item.id))
    changed()
  },
  async restoreFromBin(ids) {
    items = [...items, ...binned.filter(item => ids.includes(item.id)).map(item => ({ ...item, binnedAt: null }))].sort((a, b) => b.createdAt - a.createdAt)
    binned = binned.filter(item => !ids.includes(item.id))
    changed()
  },
  async deleteForever(ids) {
    binned = binned.filter(item => !ids.includes(item.id))
    changed()
  },
  async emptyBin() {
    binned = []
    changed()
  },
  async addPages(id, pictures) {
    const added = await Promise.all(pictures.map(async bytes => pictureOf(blobOf(bytes))))
    items = items.map(item => item.id === id ? { ...item, pages: [...item.pages, ...added] } : item)
    changed()
    return find(id)!
  },
  async markup(id, page) { return markupOf(id, page) },
  async originalPicture(id, page) {
    const blob = await (await fetch(markupOf(id, page).original)).blob()
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type }
  },
  async saveMarkup(id, page, { revision, marks, picture }) {
    if (scenario.has('marksfail')) throw new Error('The disk is full.')
    const { original } = markupOf(id, page)
    markups.set(`${id}:${page}`, { problem: '', revision: revision + 1, marks, original })
    const image = picture ? URL.createObjectURL(blobOf(picture, 'image/png')) : original
    items = items.map(item => item.id !== id ? item : {
      ...item, comments: [...item.comments.filter(comment => comment.page !== page), ...commentsIn(marks, page, shownPage(id, page))],
      ...(page ? { pages: item.pages.map((entry, index) => index === page - 1 ? { ...entry, image, thumb: image } : entry) } : { image, thumb: image })
    })
    changed()
    return { revision: revision + 1, hasChangedHidden: false }
  },
  async startMarking() {},
  async finishMarking() {},
  async closeHideNotice() {},
  async takenOff() { return [] },
  async putBackTaken() { return '' },
  async deleteTaken() {},
  async copyWithComments() {},
  async retryAi(id) {
    items = items.map(item => item.id === id ? { ...item, ai: 'pending', aiError: '' } : item)
    changed()
    void wait(1500).then(() => {
      items = items.map(item => item.id === id ? { ...item, ai: 'ready', aiSummary: 'A dark blue poster with a red circle, gold bar and bold cream type.', tags: ['poster', 'typography', 'dark'] } : item)
      changed()
    })
  },

  async styles() { return styleRecords.map(styleSummary) },
  async style(id) {
    const record = styleRecords.find(style => style.id === id)
    return record ? styleSummary(record) : null
  },
  async createStyle(name, itemIds) {
    const record: StyleRecord = { id: `s${++counter}`, name, description: '', colors: [...new Set(itemIds.map(find).filter(present).flatMap(item => item.colorsByDominance.slice(1, 2)))].slice(0, 5) }
    styleRecords = [...styleRecords, record]
    setStyle(record.id, itemIds, true)
    changed()
    return styleSummary(record)
  },
  async updateStyle(id, patch) {
    styleRecords = styleRecords.map(style => style.id === id ? { ...style, ...patch } : style)
    changed()
    return styleSummary(styleRecords.find(style => style.id === id)!)
  },
  async deleteStyleKeepingItems(id) {
    styleRecords = styleRecords.filter(style => style.id !== id)
    items = items.map(item => item.styleIds.includes(id) ? { ...item, styleIds: item.styleIds.filter(other => other !== id) } : item)
    changed()
  },
  async addToStyle(styleId, itemIds) { setStyle(styleId, itemIds, true); changed() },
  async removeFromStyle(styleId, itemIds) { setStyle(styleId, itemIds, false); changed() },
  async styleSuggestion(): Promise<StyleSuggestion | null> {
    await wait(scenario.has('slowsuggestion') ? 30_000 : 900)
    if (!openSuggestion) return null
    const { itemIds, ...rest } = openSuggestion
    return { ...rest, items: itemIds.map(find).filter(present) }
  },
  async acceptStyle(suggestionId, choice) {
    if (openSuggestion?.id !== suggestionId) throw new Error('This suggestion is no longer open.')
    const record: StyleRecord = { id: `s${++counter}`, name: choice.name, description: choice.description, colors: openSuggestion.colors }
    openSuggestion = null
    styleRecords = [record, ...styleRecords]
    setStyle(record.id, choice.itemIds, true)
    changed()
    return styleSummary(record)
  },
  async declineStyle(suggestionId) {
    if (openSuggestion?.id === suggestionId) {
      declinedSuggestion = openSuggestion
      openSuggestion = null
    }
    changed()
  },
  async reopenStyle(suggestionId) {
    if (declinedSuggestion?.id !== suggestionId) throw new Error('This suggestion is no longer available.')
    openSuggestion = declinedSuggestion
    declinedSuggestion = null
    changed()
  },

  async storage() {
    return { bytes: 1_284_000_000 + items.length * 412_000, items: items.length, dir: home }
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
    const fresh = itemIds.filter(id => !record.placements.some(p => p.itemId === id)).map(find).filter(present)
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
    Object.assign(window, { __crumbsExport: { name, bytes: png.length, url: URL.createObjectURL(blobOf(png, 'image/png')) } })
    return 'saved'
  },

  async localSearchStatus() {
    const downloadBytes = 213_898_446
    if (settings.localSearch === 'downloading') {
      localReceived += 14_000_000
      if (scenario.has('localfails') && localReceived > 60_000_000) {
        settings = { ...settings, localSearch: 'off' }
        localError = 'The download stopped. Check your connection and try again.'
      }
      if (localReceived >= downloadBytes) settings = { ...settings, localSearch: 'on' }
    }
    return { state: settings.localSearch, downloadBytes, receivedBytes: Math.min(localReceived, downloadBytes), itemsLeft: 0, itemsFailed: 0, waitsForPower: false, error: localError }
  },
  async turnOnLocalSearch() {
    localReceived = 0
    localError = ''
    settings = { ...settings, localSearch: 'downloading' }
    return settings
  },
  async turnOffLocalSearch() {
    settings = { ...settings, localSearch: 'off' }
    return settings
  },
  async settings() { return settings },
  async updateSettings(patch) {
    const { aiKey, ...rest } = patch
    if (rest.aiProvider === 'other' && !(rest.aiBaseUrl ?? (settings.aiProvider === 'other' ? settings.aiBaseUrl : ''))) throw new Error('Add the address of your AI server.')
    const moved = rest.aiProvider !== undefined && rest.aiProvider !== settings.aiProvider
    settings = { ...settings, ...rest, hasKey: aiKey === undefined ? settings.hasKey && !moved : aiKey.length > 0 }
    const provider = settings.aiProvider
    if (moved && (provider === 'openai' || provider === 'openrouter' || provider === 'anthropic')) {
      settings = { ...settings, aiBaseUrl: providerPresets[provider].baseUrl, aiModel: providerPresets[provider].model, embedModel: providerPresets[provider].embedModel }
    }
    settings.aiAccountName = settings.aiAccess === 'account' && (provider === 'openai' || provider === 'openrouter') && signedIn.has(provider) ? ACCOUNT : ''
    return settings
  },
  async signInToAi(provider) {
    stopSignIn?.()
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const timer = setTimeout(resolve, scenario.has('signinwait') ? 600_000 : 2500)
    stopSignIn = () => { clearTimeout(timer); reject(new Error('Sign-in was cancelled.')) }
    await promise.finally(() => { stopSignIn = null })
    if (scenario.has('signinfail')) throw new Error('Sign-in was cancelled in the browser, so nothing is connected yet.')
    signedIn.add(provider)
    settings = { ...settings, aiEnabled: true, aiProvider: provider, aiAccess: 'account', aiAccountName: ACCOUNT, aiBaseUrl: providerPresets[provider].baseUrl, aiModel: providerPresets[provider].model, embedModel: providerPresets[provider].embedModel }
    return settings
  },
  async cancelAiSignIn() { stopSignIn?.() },
  async signOutOfAi(provider) {
    signedIn.delete(provider)
    if (settings.aiProvider === provider) settings = { ...settings, aiAccountName: '' }
    return settings
  },
  async checkAiConnection() {
    await wait(900)
    if (settings.aiProvider === 'private') return { ok: true }
    if (settings.aiAccess === 'account' && settings.aiAccountName) return scenario.has('limit') ? { ok: false, error: 'Usage limit reached.' } : { ok: true }
    if (scenario.has('badkey')) return { ok: false, error: `${settings.aiProvider in providerPresets ? providerPresets[settings.aiProvider as 'openai'].name : 'That server'} did not accept this key. Copy the whole key from your account and paste it again.` }
    return settings.hasKey ? { ok: true } : { ok: false, error: 'No key yet. Paste your key and connect again.' }
  },
  async findModels(server) {
    await wait(700)
    if (scenario.has('badkey')) throw new Error('The key was not accepted.')
    const address = server?.address ?? settings.aiBaseUrl
    if (scenario.has('nomodels')) return { address, models: [], searchModels: [], suggested: '' }
    const makers = ['anthropic/claude-haiku-5-5', 'anthropic/claude-opus-5-6', 'anthropic/claude-sonnet-5-5', 'google/gemini-4-flash', 'openai/gpt-6.2-luna', 'openai/gpt-6.2-sol', 'qwen/qwen3.8-flash']
    const models = [...makers, ...Array.from({ length: 200 }, (_, index) => `local/model-${index + 1}`)]
    return { address, models, searchModels: ['openai/text-embedding-3-large', 'openai/text-embedding-3-small'], suggested: makers[0] }
  },
  async screenPermission(): Promise<PermissionState> { return permission },
  async openScreenPermissionSettings() {
    if (permission === 'unknown') void wait(1500).then(() => { permission = 'granted'; window.dispatchEvent(new Event('focus')) })
  },

  async screenshotStatus() {
    if (!settings.addsScreenshots) return { ...screenshots, state: 'off', waiting: 0, waitingBytes: 0 }
    if (screenshots.isBringingIn) {
      const added = Math.min(9, screenshots.waiting)
      const waiting = screenshots.waiting - added
      screenshots = { ...screenshots, waiting, waitingBytes: waiting * 1_900_000, done: screenshots.done + added, isBringingIn: waiting > 0 }
    }
    return screenshots
  },
  async lookForScreenshots() { screenshots = { ...screenshots, state: 'ready' } },
  async bringInScreenshots() { screenshots = { ...screenshots, isBringingIn: true, done: 0, total: screenshots.waiting } },
  async stopBringingInScreenshots() { screenshots = { ...screenshots, isBringingIn: false } },
  async openFolderPermissionSettings() {},

  async extensionStatus() { return extension },
  async setExtensionOn(isOn) {
    extension = { ...extension, isOn, connected: [] }
    if (isOn && !scenario.has('extensionwait')) void wait(2500).then(() => {
      if (!extension.isOn) return
      extension = { ...extension, connected: connectedHere }
      extensionListeners.forEach(listener => listener(extension))
    })
    return extension
  },
  async openFile(id) {
    Object.assign(window, { __crumbsOpened: `file:${id}` })
    return 'opened'
  },
  async showInFolder(id) { Object.assign(window, { __crumbsOpened: `folder:${id}` }) },
  async saveCopied(boardId) { return [await api.save({ kind: 'text', text: 'Leave room around the title', boardId })] },
  async copiedLink() { return 'https://example.com/chairs' },
  async isCopySecret() { return false },
  async shortcutProblems() { return scenario.has('shortcuttaken') ? ['shortcutCapture'] : [] },
  onShortcutProblemsChange() { return () => undefined },
  async setRecordingShortcut() {},
  async showExtensionFolder(kind) { Object.assign(window, { __crumbsOpened: extension.paths[kind] }) },
  onExtensionChange(cb) { extensionListeners.add(cb); return () => { extensionListeners.delete(cb) } },

  async agentActivity() { return agentActivity },
  async undoAgentChange(id) {
    agentActivity = agentActivity.map(change => change.id === id ? { ...change, isUndone: true } : change)
    changed()
  },
  async agentConnection() { return agents },
  async setAgentHttpOn(isOn) {
    agents = { ...agents, http: { ...agents.http, isOn } }
    return agents
  },
  async makeAgentToken() {
    agents = { ...agents, http: { ...agents.http, hasToken: true } }
    return `crumbs_${(++counter).toString(36)}f3k9q2x7m4t8`
  },
  async revokeAgentToken() {
    agents = { ...agents, http: { ...agents.http, hasToken: false } }
    return agents
  },

  async openUrl(url) { Object.assign(window, { __crumbsOpened: url }) },
  async copyItem() {},
  async replaceCopied() { return true },
  setMarksUnsaved() {},
  async agentApps() { return settings.sendsToAntigravity ? ['claude', 'claude-code', 'codex', 'antigravity'] : ['claude', 'claude-code', 'codex'] },
  async isAgentInstalled() { return true },
  async sendToAgent(_target, ids) { return { sent: ids.length, keptPrivate: 0 } },
  startDrag() {},

  onLeaving() { return () => {} },
  onLibraryChange(cb) { listeners.add(cb); return () => { listeners.delete(cb) } },
  onNavigateRequest(cb) { navigateListeners.add(cb); return () => { navigateListeners.delete(cb) } },

  capture: { open: () => openCapture() } as CaptureApi
}

const openCapture = fakeCapture(
  scenario.has('setup') || scenario.has('button'),
  picture => { if (permission === 'granted' || permission === 'not-needed') add({ type: 'image', title: 'Crumbs', picture: { src: picture.src, width: PRACTICE.width, height: PRACTICE.height, colors: PRACTICE.colors } }) },
  () => add({ type: 'image', title: 'Music player with soft keys', picture: art.soft(COOL, 'player') })
)

window.crumbs = api
Object.assign(window, { __crumbsFake: { capture: () => api.capture.open(), navigate: (to: Parameters<Parameters<CrumbsApi['onNavigateRequest']>[0]>[0]) => navigateListeners.forEach(listener => listener(to)) } })

if (platform === 'darwin') {
  const lights = document.createElement('div')
  lights.setAttribute('aria-hidden', 'true')
  lights.style.cssText = 'position:fixed;left:20px;top:20px;display:flex;gap:8px;z-index:2147483647;pointer-events:none'
  for (const color of ['#ff5f57', '#febc2e', '#28c840']) {
    const light = document.createElement('span')
    light.style.cssText = `width:12px;height:12px;border-radius:50%;background:${color}`
    lights.append(light)
  }
  document.body.append(lights)
}
document.documentElement.dataset.fakeDesktop = ''
