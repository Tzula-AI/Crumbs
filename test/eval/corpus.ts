import { createHash } from 'node:crypto'
import type { ComponentDetails, HexColor } from '@shared/types'
import { accents, generatedScreens, looks, patterns, type Accent, type Look, type Pattern, type Screen } from './screens'
import { absent, absentForTuning, writings, type Writing } from './writing'

export const halves = ['dev', 'held-out'] as const
export type Half = (typeof halves)[number]
export type QueryKind = 'exact' | 'paraphrase' | 'shows' | 'look' | 'small part' | 'colour' | 'similar' | 'nothing fits' | 'sounds like' | 'spoken' | 'no such sound'

export interface MuseumItem {
  id: number
  title: string
  name: string
  medium: string
  culture: string
  artist: string
  tags: string[]
  sha256: string
}

export type PictureSource = { html: string; width: number; height: number } | { museumId: number }

export type Piece = { id: string; half: Half } & (
  | { kind: 'picture'; picture: PictureSource; pageTitle: string }
  | { kind: 'component'; picture: PictureSource; component: ComponentDetails }
  | { kind: 'writing'; writing: Writing }
  | { kind: 'sound' }
)

export interface EvalQuery {
  id: string
  half: Half
  kind: QueryKind
  text?: string
  nearColor?: HexColor
  similarTo?: string
  onlyForTuning?: true
  relevant: string[]
}

export interface Corpus {
  pieces: Piece[]
  queries: EvalQuery[]
}

interface Tile {
  id: string
  half: Half
  control: Control
  look: Look
  accent: Accent
}

type Control = keyof typeof controls
const controls = {
  button: { name: 'button', html: '<button class="c">Continue</button>', css: 'padding:16px 30px;font-size:20px' },
  switch: { name: 'toggle switch', html: '<div class="c"><i></i></div>', css: 'width:110px;height:58px;padding:7px;text-align:right' },
  progress: { name: 'progress bar', html: '<div class="track"><div class="c"></div></div>', css: 'width:210px;height:22px' },
  badge: { name: 'notification badge', html: '<div class="c">12</div>', css: 'padding:8px 15px;font-size:22px;font-weight:700' }
} as const
const controlSize = { width: 420, height: 260 }
const mostForOneTag = 25
const mostSimilarSeeds = 45

function tileHtml({ control, look, accent }: Tile): string {
  const { ground, ink, line, font, radius, border } = looks[look]
  const { html, css } = controls[control]
  return `<!doctype html><meta charset="utf-8"><style>body{margin:0;height:${controlSize.height}px;display:grid;place-items:center;background:${ground};color:${ink};font-family:${font}}.c{${css};box-sizing:border-box;color:#fff;background:${accents[accent]};border:${border}px solid ${line};border-radius:${radius * 2}px}.c i{display:inline-block;width:42px;height:42px;border-radius:${radius * 2}px;background:#fff}.track{width:320px;background:${line};border-radius:${radius * 2}px}</style>${html}`
}

function generatedTiles(): Tile[] {
  const accentNames = Object.keys(accents) as Accent[]
  return (Object.keys(controls) as Control[]).flatMap((control, at) =>
    (Object.keys(looks) as Look[]).flatMap((look, row) =>
      halves.map((half, side) => ({ id: `component-${control}-${look}-${side}`, half, control, look, accent: accentNames[(at * 3 + row + side * 4) % accentNames.length] }))
    )
  )
}

function grouped<T>(entries: readonly T[], keyOf: (entry: T) => string): [string, T[]][] {
  return [...Map.groupBy(entries, keyOf)]
}

export function buildCorpus(museum: readonly MuseumItem[]): Corpus {
  const subjectHalves = new Map([...new Set(generatedScreens().map(({ family }) => family))].map((family, at) => [family, halves[at % 2]]))
  const screens = generatedScreens().map((screen) => ({ ...screen, half: subjectHalves.get(screen.family)! }))
  const tiles = generatedTiles()
  const art = museum.map((item) => ({ ...item, pieceId: `museum-${item.id}`, half: halves[createHash('sha256').update(item.name.toLowerCase()).digest()[0] % 2], isTitled: item.id % 2 === 0 }))
  const texts = writings.map((writing, at) => ({ writing, half: halves[at % 2] }))

  const pieces: Piece[] = [
    ...screens.map(({ id, half, html, width, height }): Piece => ({ id, half, kind: 'picture', picture: { html, width, height }, pageTitle: '' })),
    ...art.map(({ pieceId, half, id, title, isTitled }): Piece => ({ id: pieceId, half, kind: 'picture', picture: { museumId: id }, pageTitle: isTitled ? title : '' })),
    ...tiles.map((tile): Piece => ({
      id: tile.id, half: tile.half, kind: 'component', picture: { html: tileHtml(tile), ...controlSize },
      component: { name: '', html: controls[tile.control].html, css: `.c{${controls[tile.control].css}}`, fonts: [], spacing: [], svg: '' }
    })),
    ...texts.map(({ writing, half }): Piece => ({ id: writing.id, half, kind: 'writing', writing }))
  ]

  const queries = halves.flatMap((half) => {
    const seen = screens.filter((screen) => screen.half === half)
    const shown = art.filter((item) => item.half === half)
    const written = texts.filter((text) => text.half === half)
    const made = tiles.filter((tile) => tile.half === half)
    return [
      ...exactQueries(seen, shown, written),
      ...grouped(seen, ({ family }) => family).map(([, screensOf]) => ({ kind: 'paraphrase' as const, text: screensOf[0].subject.paraphrase, relevant: screensOf.map(({ id }) => id) })),
      ...written.map(({ writing }) => ({ kind: 'paraphrase' as const, text: writing.paraphrase, relevant: [writing.id] })),
      ...grouped(seen, ({ pattern }) => pattern).map(([pattern, screensOf]) => ({ kind: 'shows' as const, text: patterns[pattern as Pattern], relevant: screensOf.map(({ id }) => id) })),
      ...grouped(made, ({ control }) => control).map(([control, tilesOf]) => ({ kind: 'shows' as const, text: controls[control as Control].name, relevant: tilesOf.map(({ id }) => id) })),
      ...grouped(shown.flatMap((item) => [...new Set(item.tags)].map((tag) => ({ tag, id: item.pieceId }))), ({ tag }) => tag)
        .filter(([, items]) => items.length >= 2 && items.length <= mostForOneTag)
        .map(([tag, items]) => ({ kind: 'shows' as const, text: tag.toLowerCase(), relevant: items.map(({ id }) => id) })),
      ...grouped(seen, ({ look, pattern }) => `${looks[look].description}, ${patterns[pattern]}`).map(([text, screensOf]) => ({ kind: 'look' as const, text, relevant: screensOf.map(({ id }) => id) })),
      ...made.map(({ id, look, accent, control }) => ({ kind: 'look' as const, text: `${look} ${accent} ${controls[control].name}`, relevant: [id] })),
      ...grouped(seen.filter(({ part }) => part), ({ part }) => `${part!.color} ${part!.shape} icon`).map(([text, screensOf]) => ({ kind: 'small part' as const, text, relevant: screensOf.map(({ id }) => id) })),
      ...grouped([...seen, ...made], ({ accent }) => accent).map(([accent, items]) => ({ kind: 'colour' as const, nearColor: accents[accent as Accent] as HexColor, relevant: items.map(({ id }) => id) })),
      ...similarQueries(seen, shown),
      ...absent.filter((_, at) => halves[at % 2] === half).map((text) => ({ kind: 'nothing fits' as const, text, relevant: [] }))
    ].map((query, at): EvalQuery => ({ id: `${half}-${at}`, half, ...query }))
  })
  const forTuning = absentForTuning.map((text, at): EvalQuery => ({ id: `tuning-${at}`, half: 'dev', kind: 'nothing fits', text, onlyForTuning: true, relevant: [] }))
  return { pieces, queries: [...queries, ...forTuning] }
}

function exactQueries(
  screens: readonly Screen[],
  art: readonly (MuseumItem & { pieceId: string; isTitled: boolean })[],
  texts: readonly { writing: Writing }[]
) {
  return [
    ...grouped(screens, ({ subject }) => subject.brand).map(([brand, screensOf]) => ({ kind: 'exact' as const, text: brand.toLowerCase(), relevant: screensOf.map(({ id }) => id) })),
    ...texts.map(({ writing }) => ({ kind: 'exact' as const, text: writing.exact, relevant: [writing.id] })),
    ...grouped(art.filter(({ isTitled }) => isTitled), ({ title }) => title)
      .filter(([title, items]) => items.length === 1 && title.split(' ').length >= 3 && title.length <= 60)
      .slice(0, 40)
      .map(([title, items]) => ({ kind: 'exact' as const, text: title, relevant: [items[0].pieceId] }))
  ]
}

function similarQueries(screens: readonly Screen[], art: readonly (MuseumItem & { pieceId: string })[]) {
  const groups = [
    ...grouped(screens, ({ look, pattern }) => `${look} ${pattern}`).map(([, items]) => items.map(({ id }) => id)),
    ...grouped(art, ({ name }) => name.toLowerCase()).map(([, items]) => items.map(({ pieceId }) => pieceId))
  ]
  return groups
    .filter((ids) => ids.length >= 3)
    .slice(0, mostSimilarSeeds)
    .map(([seed, ...others]) => ({ kind: 'similar' as const, similarTo: seed, relevant: others }))
}
