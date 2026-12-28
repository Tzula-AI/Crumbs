import { randomFrom, type Random } from './random'

export interface Subject {
  id: string
  brand: string
  title: string
  line: string
  words: string[]
  paraphrase: string
}

export interface Screen {
  id: string
  family: string
  html: string
  width: number
  height: number
  subject: Subject
  pattern: Pattern
  look: Look
  accent: Accent
  part: Part | null
}

export const subjects: readonly Subject[] = [
  { id: 'plants', brand: 'Fernhill', title: 'Houseplant care', line: 'Watering reminders for every pot', words: ['Monstera', 'Repotting', 'Leaf mist', 'Soil mix'], paraphrase: 'keeping indoor greenery alive' },
  { id: 'flights', brand: 'Altivo', title: 'Cheap flights', line: 'Compare airlines and book a seat', words: ['Boarding', 'Window seat', 'Layover', 'Departures'], paraphrase: 'plane tickets on a budget' },
  { id: 'running', brand: 'Stridely', title: 'Marathon training', line: 'A running schedule that adapts', words: ['Long run', 'Tempo', 'Rest day', 'Heart rate'], paraphrase: 'getting fit for a long race' },
  { id: 'recipes', brand: 'Panful', title: 'Weeknight dinners', line: 'Recipes ready in thirty minutes', words: ['Garlic noodles', 'Roast squash', 'Shopping list', 'Servings'], paraphrase: 'quick meals to cook after work' },
  { id: 'banking', brand: 'Quillbank', title: 'Current account', line: 'See where your money goes', words: ['Savings pot', 'Direct debit', 'Overdraft', 'Payday'], paraphrase: 'keeping an eye on personal finances' },
  { id: 'sleep', brand: 'Lullen', title: 'Sleep tracker', line: 'Understand your nights', words: ['Deep sleep', 'Bedtime', 'Snoring', 'Woke up'], paraphrase: 'measuring how well you rest' },
  { id: 'wine', brand: 'Vintara', title: 'Wine cellar', line: 'Bottles worth opening tonight', words: ['Merlot', 'Tannins', 'Vineyard', 'Decant'], paraphrase: 'a collection of drinks made from grapes' },
  { id: 'pets', brand: 'Pawster', title: 'Dog walkers', line: 'Someone kind for your puppy', words: ['Leash', 'Vet notes', 'Treats', 'Pickup'], paraphrase: 'hiring help for a canine companion' },
  { id: 'books', brand: 'Folio Lane', title: 'Reading list', line: 'Novels your friends loved', words: ['Hardback', 'Chapter', 'Library card', 'Borrowed'], paraphrase: 'literature to get through this year' },
  { id: 'homes', brand: 'Keystead', title: 'Flats to rent', line: 'Two bedrooms near the park', words: ['Deposit', 'Balcony', 'Viewing', 'Landlord'], paraphrase: 'looking for an apartment' },
  { id: 'music', brand: 'Tonearm', title: 'Vinyl records', line: 'Rare pressings, honestly graded', words: ['Side A', 'Sleeve', 'Turntable', 'Reissue'], paraphrase: 'old albums for a collector' },
  { id: 'weather', brand: 'Nimbus', title: 'Storm forecast', line: 'Rain by the hour', words: ['Humidity', 'Gusts', 'Sunrise', 'Pressure'], paraphrase: 'whether to bring an umbrella tomorrow' },
  { id: 'charity', brand: 'Openhand', title: 'Monthly donations', line: 'Clean water for villages', words: ['Gift aid', 'Volunteers', 'Wells built', 'Sponsor'], paraphrase: 'giving to a good cause' },
  { id: 'security', brand: 'Bastion', title: 'Password manager', line: 'One vault for every login', words: ['Two-step', 'Breach alert', 'Vault', 'Autofill'], paraphrase: 'storing credentials safely' },
  { id: 'jobs', brand: 'Hirewell', title: 'Open positions', line: 'Remote roles, clear salaries', words: ['Interview', 'Cover letter', 'Shortlist', 'Start date'], paraphrase: 'finding new employment' },
  { id: 'cars', brand: 'Voltway', title: 'Electric cars', line: 'Charge points along the route', words: ['Range', 'Kilowatts', 'Fast charge', 'Test drive'], paraphrase: 'vehicles that need no petrol' },
  { id: 'dental', brand: 'Molar & Co', title: 'Dentist appointments', line: 'Check-ups without the wait', words: ['Hygienist', 'X-ray', 'Filling', 'Whitening'], paraphrase: 'getting your teeth looked at' },
  { id: 'wedding', brand: 'Evermore', title: 'Wedding planner', line: 'Guests, flowers and the band', words: ['RSVP', 'Seating plan', 'Bouquet', 'First dance'], paraphrase: 'organising the day you marry' },
  { id: 'chess', brand: 'Rookery', title: 'Chess lessons', line: 'Openings explained by masters', words: ['Checkmate', 'Gambit', 'Endgame', 'Rating'], paraphrase: 'improving at a board game of strategy' },
  { id: 'moving', brand: 'Boxwise', title: 'House removals', line: 'Two movers and a van', words: ['Bubble wrap', 'Inventory', 'Stairs', 'Storage unit'], paraphrase: 'transporting furniture to a new place' },
  { id: 'language', brand: 'Parlo', title: 'Learn Italian', line: 'Ten minutes of speaking a day', words: ['Verbs', 'Streak', 'Pronounce', 'Flashcards'], paraphrase: 'becoming fluent in a foreign tongue' },
  { id: 'coffee', brand: 'Slowdrip', title: 'Coffee subscription', line: 'Beans roasted on Monday', words: ['Espresso', 'Grind size', 'Single origin', 'Refill'], paraphrase: 'a regular delivery of caffeine' },
  { id: 'tax', brand: 'Ledgerly', title: 'Tax return', line: 'File before the deadline', words: ['Allowance', 'Receipts', 'Self-employed', 'Refund'], paraphrase: 'paperwork owed to the government' },
  { id: 'museum', brand: 'Gallerist', title: 'Exhibition tickets', line: 'Late opening on Fridays', words: ['Audio guide', 'Sculpture hall', 'Members', 'Cloakroom'], paraphrase: 'an evening out looking at art' }
]

export type Pattern = 'pricing' | 'dashboard' | 'signin' | 'chat' | 'calendar' | 'board' | 'table' | 'article'
export const patterns: Record<Pattern, string> = {
  pricing: 'pricing plans side by side',
  dashboard: 'dashboard with charts',
  signin: 'login form',
  chat: 'chat conversation with message bubbles',
  calendar: 'monthly calendar grid',
  board: 'kanban board with columns of cards',
  table: 'data table with many rows',
  article: 'long article page of text'
}

export type Look = 'light' | 'dark' | 'editorial' | 'brutalist'
export const looks: Record<Look, { description: string; ground: string; panel: string; ink: string; line: string; font: string; radius: number; border: number }> = {
  light: { description: 'clean minimal white interface', ground: '#f6f7f9', panel: '#ffffff', ink: '#1b1e25', line: '#e2e5ea', font: 'sans-serif', radius: 14, border: 1 },
  dark: { description: 'dark mode interface', ground: '#0e1014', panel: '#1a1d24', ink: '#eceef2', line: '#2b303a', font: 'sans-serif', radius: 14, border: 1 },
  editorial: { description: 'elegant serif magazine layout on cream paper', ground: '#f4ecdc', panel: '#fbf6ea', ink: '#33291c', line: '#d9ccb2', font: 'serif', radius: 0, border: 1 },
  brutalist: { description: 'brutalist design with thick black borders', ground: '#ffffff', panel: '#ffffff', ink: '#000000', line: '#000000', font: 'monospace', radius: 0, border: 6 }
}

export const accents = { red: '#d92b2b', orange: '#ee7a1a', yellow: '#f0c419', green: '#239a4b', teal: '#149c9c', blue: '#2560e0', purple: '#7a3fd0', pink: '#e64a94' } as const
export type Accent = keyof typeof accents

export const parts = {
  heart: '<path d="M50 88 12 50a22 22 0 0 1 38-28 22 22 0 0 1 38 28z"/>',
  star: '<path d="m50 6 13 29 32 4-24 21 7 32-28-16-28 16 7-32L5 39l32-4z"/>',
  house: '<path d="M50 8 6 46h12v44h24V62h16v28h24V46h12z"/>',
  tree: '<path d="M50 4 18 44h14L10 74h32v20h16V74h32L68 44h14z"/>',
  fish: '<path d="M6 50c16-28 46-30 64-6l22-18v48L70 56C52 80 22 78 6 50z"/><circle cx="26" cy="46" r="5" fill="#fff"/>',
  umbrella: '<path d="M6 52a44 44 0 0 1 88 0H54v30a12 12 0 0 1-24 0h8a4 4 0 0 0 8 0V52z"/>',
  moon: '<path d="M66 8a44 44 0 1 0 26 58A36 36 0 0 1 66 8z"/>',
  lightning: '<path d="M58 4 18 56h26l-8 40 44-56H52z"/>',
  cup: '<path d="M14 24h58v10h8a16 16 0 0 1 0 32h-9a26 26 0 0 1-22 16H36a22 22 0 0 1-22-22zm58 20v12h7a6 6 0 0 0 0-12z"/>',
  key: '<path d="M30 28a22 22 0 1 0 20 30h16v12h12V58h16V44H50a22 22 0 0 0-20-16zm0 14a8 8 0 1 1 0 16 8 8 0 0 1 0-16z"/>'
} as const
export type PartShape = keyof typeof parts
export interface Part {
  shape: PartShape
  color: Accent
}

const cellsInMonth = 35
const paragraphs = 108

function bodyOf(pattern: Pattern, subject: Subject, random: Random): string {
  const { words, line } = subject
  const amount = () => String(10 + Math.floor(random.next() * 900))
  const card = (inside: string) => `<div class="card">${inside}</div>`
  switch (pattern) {
    case 'pricing':
      return `<div class="row">${['Starter', 'Plus', 'Studio'].map((plan, index) => card(`<h2>${plan}</h2><strong>$${(index + 1) * 9}</strong><p>${words[index]}</p><p>${words[index + 1]}</p><b class="button">Choose ${plan}</b>`)).join('')}</div>`
    case 'dashboard':
      return `<div class="row">${words.map((word) => card(`<p>${word}</p><strong>${amount()}</strong>`)).join('')}</div>${card(`<p>${line}</p><div class="chart">${Array.from({ length: 16 }, () => `<i style="height:${15 + random.next() * 85}%"></i>`).join('')}</div>`)}`
    case 'signin':
      return `<div class="narrow">${card(`<h2>Welcome back</h2><p>Email</p><div class="field">name@example.com</div><p>Password</p><div class="field">••••••••••</div><b class="button wide">Sign in</b><p>${line}</p>`)}</div>`
    case 'chat':
      return [...words, line, 'Sounds good to me'].map((word, index) => `<div class="bubble" data-mine="${index % 2}">${word}${index % 2 ? '' : '?'}</div>`).join('')
    case 'calendar':
      return `<div class="month">${Array.from({ length: cellsInMonth }, (_, day) => `<div class="day">${(day % 31) + 1}${day % 6 === 2 ? `<b class="button small">${words[day % words.length]}</b>` : ''}</div>`).join('')}</div>`
    case 'board':
      return `<div class="row">${['To do', 'Doing', 'Done'].map((column) => `<div class="column"><h2>${column}</h2>${random.some(words, 3).map((word) => card(`<p>${word}</p>`)).join('')}</div>`).join('')}</div>`
    case 'table':
      return `<table>${Array.from({ length: 14 }, (_, row) => `<tr><td>${words[row % words.length]}</td><td>${amount()}</td><td>${amount()}</td><td>${row % 3 ? 'Paid' : 'Waiting'}</td></tr>`).join('')}</table>`
    case 'article':
      return Array.from({ length: paragraphs }, (_, at) => `${at % 4 === 0 ? `<h2>${words[(at / 4) % words.length]}</h2>` : ''}<p>${line}. ${random.some(words, 3).join(', ')} and what we learned from each of them over the past year, told slowly and in order.</p>`).join('')
  }
}

const partSize = 64

function pageOf(screen: Omit<Screen, 'html'>, random: Random): string {
  const { subject, pattern, look, accent, part, width, height } = screen
  const { ground, panel, ink, line, font, radius, border } = looks[look]
  const color = accents[accent]
  const zoom = width / 1280
  const mark = part ? `<svg viewBox="0 0 100 100" fill="${accents[part.color]}" style="position:absolute;width:${partSize}px;height:${partSize}px;left:${Math.round((0.08 + random.next() * 0.8) * width)}px;top:${Math.round((0.72 + random.next() * 0.2) * height)}px">${parts[part.shape]}</svg>` : ''
  return `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;width:${width}px;height:${height}px;overflow:hidden;position:relative;background:${ground};color:${ink};font-family:${font}}
main{zoom:${zoom};padding:32px 48px}header{display:flex;gap:24px;align-items:center;margin-bottom:28px}header b{font-size:22px}header span{flex:1}
h1{font-size:44px;margin:0 0 8px}h2{font-size:21px;margin:0 0 10px}p{font-size:16px;line-height:1.5;margin:0 0 10px}strong{display:block;font-size:34px;margin:0 0 10px}
.row{display:flex;gap:20px;margin:24px 0}.row>*{flex:1}.card,.field{background:${panel};border:${border}px solid ${line};border-radius:${radius}px;padding:20px;margin-bottom:14px}.field{padding:10px}
.button{display:inline-block;background:${color};color:#fff;border-radius:${radius}px;padding:11px 18px}.wide{display:block;text-align:center}.small{display:block;padding:3px 6px;font-size:12px;margin-top:8px}
.chart{height:220px;display:flex;gap:10px;align-items:end}.chart i{flex:1;background:${color}}.narrow{width:400px;margin:20px auto}
.bubble{width:max-content;max-width:60%;background:${panel};border:${border}px solid ${line};border-radius:${radius + 6}px;padding:13px 18px;margin:12px 0}.bubble[data-mine="1"]{margin-left:auto;background:${color};color:#fff}
.month{display:grid;grid-template-columns:repeat(7,1fr);margin-top:20px}.day{height:92px;border:${border / 2}px solid ${line};padding:8px;background:${panel}}
.column{background:${panel};border:${border}px solid ${line};border-radius:${radius}px;padding:16px}table{width:100%;border-collapse:collapse;margin-top:20px;background:${panel}}td{border:${border / 2}px solid ${line};padding:11px;font-size:16px}
</style><main><header><b>${subject.brand}</b><span></span><b class="button">Get started</b></header><h1>${subject.title}</h1><p>${subject.line}</p>${bodyOf(pattern, subject, random)}</main>${mark}`
}

const sizes = { usual: [1280, 800], large: [2880, 1800], long: [1280, 5200] } as const

export function generatedScreens(): Screen[] {
  const patternNames = Object.keys(patterns) as Pattern[]
  const lookNames = Object.keys(looks) as Look[]
  const accentNames = Object.keys(accents) as Accent[]
  const shapes = Object.keys(parts) as PartShape[]
  return subjects.flatMap((subject, at) =>
    Array.from({ length: 10 }, (_, turn) => {
      const random = randomFrom(at * 100 + turn + 1)
      const size = turn < 4 ? 'usual' : turn < 8 ? 'large' : 'long'
      const [width, height] = sizes[size]
      const pattern = size === 'long' ? 'article' : patternNames[(at * 3 + turn) % (patternNames.length - 1)]
      const part = size === 'usual' ? null : { shape: shapes[(at + turn * 3) % shapes.length], color: accentNames[(at * 5 + turn) % accentNames.length] }
      const screen = {
        id: `screen-${subject.id}-${turn}`, family: subject.id, width, height, subject, pattern, part,
        look: lookNames[(at + turn) % lookNames.length], accent: accentNames[(at + turn * 3) % accentNames.length]
      }
      return { ...screen, html: pageOf(screen, random) }
    })
  )
}
