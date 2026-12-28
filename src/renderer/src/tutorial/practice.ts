import type { HexColor, Item } from '@shared/types'

export interface Picture {
  name: string
  src: string
}

const WIDTH = 480
const HEIGHT = 320
const CLOSE_ENOUGH = 70
const SHAPE_TOLERANCE = 0.03

const drawn = (body: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}">${body}</svg>`)}`
const ground = (fill: string) => `<rect width="${WIDTH}" height="${HEIGHT}" fill="${fill}"/>`

const KITE = drawn(`${ground('#f3e3c8')}
<circle cx="372" cy="96" r="42" fill="#f7c66b"/>
<path d="M0 214 C90 150 170 176 250 206 S410 150 480 190 V320 H0Z" fill="#f0a35e"/>
<path d="M0 252 C110 196 200 250 300 232 S420 214 480 240 V320 H0Z" fill="#e8743b"/>
<path d="M0 290 C120 252 250 300 360 276 S440 270 480 280 V320 H0Z" fill="#b8452a"/>
<path d="M150 46 L186 92 L150 150 L114 92Z" fill="#2f4858"/>
<path d="M150 46 V150 M114 92 H186" stroke="#f3e3c8" stroke-width="2"/>
<path d="M150 150 C138 190 176 206 160 252" fill="none" stroke="#2f4858" stroke-width="2.5" stroke-linecap="round"/>
<pattern id="weave" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 0h3v3h-3z M3 3h3v3h-3z" fill="#5a2a10"/></pattern>
<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#weave)" opacity=".055"/>`)

const VASES = drawn(`${ground('#e7ecdf')}
<rect y="236" width="480" height="84" fill="#c9b79c"/>
<path d="M104 240 C70 190 92 130 110 108 H150 C168 130 190 190 156 240Z" fill="#c2643c"/>
<path d="M214 240 C196 200 204 96 222 70 H258 C276 96 284 200 266 240Z" fill="#7d8f77"/>
<path d="M326 240 C300 214 306 170 330 150 H374 C398 170 404 214 378 240Z" fill="#e3b9a0"/>`)

const POSTER = drawn(`${ground('#f1ead9')}
<circle cx="300" cy="140" r="104" fill="#e2512d"/>
<rect x="40" y="196" width="300" height="34" fill="#1f3a5f" transform="rotate(-14 190 213)"/>
<rect x="70" y="246" width="220" height="22" fill="#f2b632" transform="rotate(-14 180 257)"/>
<rect x="40" y="40" width="120" height="12" fill="#1a1a1a"/><rect x="40" y="62" width="76" height="12" fill="#1a1a1a"/>`)

const WAVES = drawn(`${ground('#12263a')}
<circle cx="110" cy="84" r="30" fill="#f6f7eb"/>
<path d="M0 190 C60 160 120 220 180 190 S300 160 360 190 S440 210 480 190 V320 H0Z" fill="#1c5d8a"/>
<path d="M0 236 C70 206 130 262 200 236 S320 208 390 236 S450 250 480 236 V320 H0Z" fill="#20a4f3"/>
<path d="M0 282 C80 258 150 300 230 282 S360 262 480 282 V320 H0Z" fill="#8fd3fb"/>`)

const TOWER = drawn(`${ground('#cfe3ee')}
<rect y="262" width="480" height="58" fill="#9f9282"/>
<rect x="170" y="52" width="140" height="210" fill="#e8e2d6"/>
<rect x="310" y="120" width="90" height="142" fill="#c9b79c"/>
${[0, 1, 2, 3, 4].flatMap(row => [0, 1, 2].map(column => `<rect x="${190 + column * 38}" y="${74 + row * 36}" width="24" height="20" fill="#2a2c33"/>`)).join('')}`)

const TILES = drawn(`${ground('#f7f1e5')}
${[0, 1, 2, 3, 4, 5].flatMap(column => [0, 1, 2, 3].map(row => {
  const x = column * 80, y = row * 80
  const fill = ['#17bebb', '#ffc914', '#e4572e', '#2e282a'][(column + row * 3) % 4]
  return (column + row) % 2 ? `<path d="M${x} ${y} h80 a80 80 0 0 1 -80 80Z" fill="${fill}"/>` : `<path d="M${x + 80} ${y + 80} h-80 a80 80 0 0 1 80 -80Z" fill="${fill}"/>`
})).join('')}`)

export const PRACTICE = {
  title: 'Kite over orange hills',
  describes: 'A kite flying over orange hills',
  words: 'orange kite',
  tags: ['practice', 'kite', 'hills'],
  src: KITE,
  width: WIDTH,
  height: HEIGHT,
  colors: ['#f3e3c8', '#e8743b', '#b8452a', '#f7c66b', '#2f4858'] as HexColor[]
}

export const PICTURES: Picture[] = [
  { name: PRACTICE.title, src: KITE },
  { name: 'Three vases', src: VASES },
  { name: 'Poster with a red circle', src: POSTER },
  { name: 'Waves at night', src: WAVES },
  { name: 'Tower in morning light', src: TOWER },
  { name: 'Quarter circle tiles', src: TILES }
]

function channels(hex: string) {
  const value = parseInt(hex.slice(1), 16)
  return [value >> 16 & 255, value >> 8 & 255, value & 255]
}

function apart(one: string, other: string) {
  const [a, b] = [channels(one), channels(other)]
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

export function looksLikePractice(item: Item): boolean {
  const known = item.colorsByDominance.slice(0, 4).filter(color => PRACTICE.colors.some(other => apart(color, other) < CLOSE_ENOUGH))
  const isSameShape = Math.abs(item.width / item.height / (WIDTH / HEIGHT) - 1) < SHAPE_TOLERANCE
  return item.type === 'image' && isSameShape && known.length >= 3
}

export async function practiceBytes(): Promise<Uint8Array> {
  const picture = new Image()
  picture.src = PRACTICE.src
  await picture.decode()
  const canvas = new OffscreenCanvas(WIDTH * 2, HEIGHT * 2)
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
}
