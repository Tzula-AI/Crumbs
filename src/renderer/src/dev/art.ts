import type { HexColor } from '@shared/types'

export interface Art {
  src: string
  width: number
  height: number
  colors: HexColor[]
}

type Palette = readonly [HexColor, HexColor, HexColor, HexColor, HexColor]

const sans = `font-family="Helvetica Neue, Helvetica, Arial, sans-serif"`
const serif = `font-family="Georgia, 'Times New Roman', serif"`

function seeded(seed: number) {
  let state = seed * 2654435761 % 4294967296
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

function finish(width: number, height: number, palette: Palette, body: string): Art {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`
  return { src: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, width, height, colors: [...palette] }
}

const lines = (x: number, y: number, widths: number[], gap: number, height: number, fill: string, opacity = 1) =>
  widths.map((w, i) => `<rect x="${x}" y="${y + i * gap}" width="${w}" height="${height}" rx="${height / 2}" fill="${fill}" opacity="${opacity}"/>`).join('')

export function poster(p: Palette, title: string, detail: string): Art {
  const [bg, a, b, c, ink] = p
  const words = title.split(' ')
  return finish(600, 840, p, `
    <rect width="600" height="840" fill="${bg}"/>
    <circle cx="410" cy="300" r="250" fill="${a}"/>
    <rect x="-40" y="380" width="520" height="120" fill="${b}" transform="rotate(-18 220 440)"/>
    <rect x="60" y="470" width="420" height="34" fill="${c}" transform="rotate(-18 220 440)"/>
    <text x="44" y="78" ${sans} font-size="19" font-weight="500" fill="${ink}">${detail}</text>
    <rect x="44" y="96" width="512" height="2" fill="${ink}"/>
    ${words.map((w, i) => `<text x="40" y="${800 - (words.length - 1 - i) * 92}" ${sans} font-size="104" font-weight="700" letter-spacing="-5" fill="${ink}">${w}</text>`).join('')}
  `)
}

export function dashboard(p: Palette): Art {
  const [bg, a, b, c, ink] = p
  const points = [0, 46, 30, 78, 64, 110, 92, 150, 132, 170].map((v, i) => `${352 + i * 58},${470 - v}`).join(' ')
  return finish(1200, 780, p, `
    <rect width="1200" height="780" fill="${bg}"/>
    <rect x="0" y="0" width="240" height="780" fill="${ink}" opacity=".06"/>
    <circle cx="48" cy="52" r="14" fill="${a}"/>
    ${lines(76, 46, [96], 0, 12, ink, 0.8)}
    ${lines(34, 120, [150, 118, 136, 102, 126], 44, 12, ink, 0.32)}
    <rect x="22" y="152" width="196" height="36" rx="10" fill="${ink}" opacity=".08"/>
    ${lines(300, 56, [240], 0, 22, ink, 0.9)}
    ${[0, 1, 2].map(i => `<rect x="${300 + i * 290}" y="110" width="266" height="130" rx="18" fill="${ink}" opacity=".05"/>
      ${lines(324 + i * 290, 136, [80], 0, 10, ink, 0.4)}
      ${lines(324 + i * 290, 172, [130 - i * 22], 0, 30, i === 0 ? a : ink, i === 0 ? 1 : 0.85)}`).join('')}
    <rect x="300" y="270" width="856" height="250" rx="18" fill="${ink}" opacity=".05"/>
    <polyline points="${points}" fill="none" stroke="${a}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
    <polyline points="${points.split(' ').map((pt, i) => { const [x, y] = pt.split(','); return `${x},${Number(y) + 40 + (i % 3) * 14}` }).join(' ')}" fill="none" stroke="${b}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
    ${[0, 1, 2, 3].map(i => `<circle cx="324" cy="${574 + i * 50}" r="13" fill="${[a, b, c, a][i]}"/>
      ${lines(352, 568 + i * 50, [220 - i * 30], 0, 12, ink, 0.7)}
      ${lines(760, 568 + i * 50, [90], 0, 12, ink, 0.3)}
      ${lines(1060, 568 + i * 50, [70], 0, 12, ink, 0.3)}`).join('')}
  `)
}

export function phone(p: Palette, heading: string): Art {
  const [bg, a, b, c, ink] = p
  return finish(600, 1100, p, `
    <rect width="600" height="1100" fill="${bg}"/>
    <text x="48" y="150" ${serif} font-size="64" fill="${ink}">${heading}</text>
    ${lines(48, 190, [300], 0, 14, ink, 0.4)}
    <rect x="48" y="250" width="504" height="380" rx="36" fill="${a}"/>
    <circle cx="420" cy="380" r="90" fill="${b}"/>
    <path d="M48 630 V540 Q200 430 330 520 T552 470 V594 A36 36 0 0 1 516 630 H84 A36 36 0 0 1 48 594Z" fill="${c}"/>
    ${[0, 1, 2].map(i => `<rect x="48" y="${680 + i * 104}" width="80" height="80" rx="20" fill="${[b, c, a][i]}"/>
      ${lines(152, 700 + i * 104, [220 - i * 30], 0, 16, ink, 0.85)}
      ${lines(152, 732 + i * 104, [140], 0, 12, ink, 0.35)}`).join('')}
    <rect x="150" y="1010" width="300" height="64" rx="32" fill="${ink}"/>
    ${[0, 1, 2].map(i => `<circle cx="${220 + i * 80}" cy="1042" r="10" fill="${bg}" opacity="${i === 0 ? 1 : 0.45}"/>`).join('')}
  `)
}

export function interior(p: Palette): Art {
  const [wall, sofa, accent, wood, ink] = p
  return finish(900, 1100, p, `
    <rect width="900" height="1100" fill="${wall}"/>
    <rect y="800" width="900" height="300" fill="${wood}"/>
    <rect x="90" y="110" width="300" height="420" fill="#ffffff" opacity=".55"/>
    <rect x="236" y="110" width="8" height="420" fill="${wall}"/>
    <rect x="90" y="316" width="300" height="8" fill="${wall}"/>
    <path d="M390 530 L640 1100 H120 L90 530Z" fill="#ffffff" opacity=".16"/>
    <rect x="560" y="170" width="220" height="280" fill="${ink}" opacity=".9"/>
    <rect x="580" y="190" width="180" height="240" fill="${wall}"/>
    <circle cx="670" cy="290" r="56" fill="${accent}"/>
    <rect x="580" y="330" width="180" height="100" fill="${sofa}"/>
    <ellipse cx="470" cy="960" rx="380" ry="70" fill="${accent}" opacity=".35"/>
    <rect x="170" y="600" width="560" height="170" rx="46" fill="${sofa}"/>
    <rect x="140" y="690" width="620" height="150" rx="40" fill="${sofa}"/>
    <rect x="140" y="690" width="620" height="150" rx="40" fill="${ink}" opacity=".08"/>
    <rect x="250" y="640" width="130" height="110" rx="26" fill="${accent}"/>
    <rect x="190" y="836" width="14" height="60" fill="${ink}"/><rect x="696" y="836" width="14" height="60" fill="${ink}"/>
    <path d="M800 900 V420 Q800 330 720 330" fill="none" stroke="${ink}" stroke-width="8"/>
    <path d="M660 330 H740 L770 410 H630Z" fill="${ink}"/>
    <rect x="60" y="800" width="90" height="110" rx="14" fill="${ink}" opacity=".85"/>
    ${[-50, -18, 16, 48].map((r, i) => `<ellipse cx="105" cy="690" rx="26" ry="120" fill="${i % 2 ? accent : sofa}" transform="rotate(${r} 105 800)" opacity=".9"/>`).join('')}
  `)
}

export function album(p: Palette, kind: 'rings' | 'sun' | 'dots' | 'waves' | 'halves', seed = 1): Art {
  const [bg, a, b, c, ink] = p
  const rand = seeded(seed)
  const body = {
    rings: () => [360, 300, 240, 180, 120, 60].map((r, i) => `<circle cx="400" cy="400" r="${r}" fill="${[a, b, c, bg, a, ink][i]}"/>`).join(''),
    sun: () => `<circle cx="400" cy="360" r="220" fill="${a}"/>${[0, 1, 2, 3, 4, 5].map(i => `<rect y="${420 + i * 64}" width="800" height="${18 + i * 7}" fill="${bg}"/>`).join('')}<rect y="700" width="800" height="100" fill="${b}"/>`,
    dots: () => Array.from({ length: 64 }, (_, i) => `<circle cx="${85 + (i % 8) * 90}" cy="${85 + Math.floor(i / 8) * 90}" r="${10 + rand() * 30}" fill="${[a, b, c, ink][Math.floor(rand() * 4)]}"/>`).join(''),
    waves: () => Array.from({ length: 11 }, (_, i) => `<path d="M-20 ${120 + i * 62} Q180 ${40 + i * 62 + rand() * 60} 400 ${120 + i * 62} T820 ${120 + i * 62}" fill="none" stroke="${[a, b, c][i % 3]}" stroke-width="${10 + (i % 4) * 5}" stroke-linecap="round"/>`).join(''),
    halves: () => `<path d="M400 90 A310 310 0 0 0 400 710Z" fill="${a}"/><path d="M400 190 A210 210 0 0 1 400 610Z" fill="${b}"/><circle cx="400" cy="400" r="46" fill="${ink}"/><rect x="90" y="724" width="620" height="6" fill="${c}"/>`
  }[kind]()
  return finish(800, 800, p, `<rect width="800" height="800" fill="${bg}"/>${body}`)
}

export function landscape(p: Palette): Art {
  const [sky, sun, far, mid, near] = p
  return finish(1200, 800, p, `
    <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky}"/><stop offset="1" stop-color="${sun}" stop-opacity=".55"/></linearGradient></defs>
    <rect width="1200" height="800" fill="${sky}"/><rect width="1200" height="800" fill="url(#s)"/>
    <circle cx="820" cy="330" r="120" fill="${sun}"/>
    <path d="M0 520 Q200 380 420 470 T820 420 T1200 470 V800 H0Z" fill="${far}" opacity=".55"/>
    <path d="M0 600 Q260 450 520 560 T1000 520 T1200 560 V800 H0Z" fill="${far}"/>
    <path d="M0 680 Q300 560 620 660 T1200 620 V800 H0Z" fill="${mid}"/>
    <path d="M0 760 Q340 660 700 740 T1200 710 V800 H0Z" fill="${near}"/>
  `)
}

export function specimen(p: Palette, glyphs: string, face: string, italic = false): Art {
  const [bg, a, , c, ink] = p
  return finish(900, 700, p, `
    <rect width="900" height="700" fill="${bg}"/>
    <text x="52" y="520" ${serif} font-size="500" ${italic ? 'font-style="italic"' : ''} letter-spacing="-20" fill="${ink}">${glyphs}</text>
    <rect x="52" y="560" width="796" height="2" fill="${ink}"/>
    <text x="52" y="612" ${sans} font-size="26" font-weight="500" fill="${ink}">${face}</text>
    <text x="52" y="652" ${serif} font-size="26" fill="${ink}" opacity=".6">ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789</text>
    <circle cx="800" cy="110" r="46" fill="${a}"/><circle cx="730" cy="110" r="46" fill="${c}" opacity=".85"/>
  `)
}

export function architecture(p: Palette, seed = 3): Art {
  const [sky, a, b, shade, ink] = p
  const rand = seeded(seed)
  const block = (x: number, y: number, w: number, fill: string, cols: number) => {
    const rows = Math.floor((1100 - y - 60) / 62)
    const cell = (w - 40) / cols
    return `<rect x="${x}" y="${y}" width="${w}" height="${1100 - y}" fill="${fill}"/>` +
      Array.from({ length: rows * cols }, (_, i) => `<rect x="${x + 20 + (i % cols) * cell + 6}" y="${y + 40 + Math.floor(i / cols) * 62}" width="${cell - 12}" height="38" fill="${rand() > 0.72 ? sky : ink}" opacity="${rand() > 0.72 ? 0.9 : 0.5}"/>`).join('')
  }
  return finish(800, 1100, p, `
    <rect width="800" height="1100" fill="${sky}"/>
    <circle cx="640" cy="170" r="70" fill="#ffffff" opacity=".7"/>
    ${block(40, 420, 260, b, 4)}
    ${block(260, 180, 300, a, 5)}
    <path d="M560 180 L640 260 V1100 H560Z" fill="${shade}"/>
    ${block(600, 560, 200, b, 3)}
    <rect y="1040" width="800" height="60" fill="${ink}" opacity=".85"/>
  `)
}

export function stillLife(p: Palette): Art {
  const [bg, a, b, c, table] = p
  return finish(900, 900, p, `
    <rect width="900" height="900" fill="${bg}"/>
    <rect y="640" width="900" height="260" fill="${table}"/>
    <ellipse cx="300" cy="650" rx="150" ry="22" fill="#000000" opacity=".14"/>
    <ellipse cx="560" cy="650" rx="120" ry="18" fill="#000000" opacity=".14"/>
    <ellipse cx="730" cy="650" rx="90" ry="14" fill="#000000" opacity=".14"/>
    <path d="M250 300 H330 V380 Q420 440 420 540 Q420 640 290 640 Q160 640 160 540 Q160 440 250 380Z" fill="${a}"/>
    <path d="M520 220 H580 V470 Q640 500 640 570 Q640 640 550 640 Q460 640 460 570 Q460 500 520 470Z" fill="${b}"/>
    <path d="M670 520 H780 Q800 640 725 640 Q650 640 670 520Z" fill="${c}"/>
    <path d="M550 220 Q520 90 600 60 M550 220 Q600 120 680 130" fill="none" stroke="${table}" stroke-width="7" stroke-linecap="round"/>
    <circle cx="602" cy="58" r="20" fill="${a}"/><circle cx="684" cy="130" r="16" fill="${c}"/>
  `)
}

export function pattern(p: Palette, seed = 7): Art {
  const [bg, a, b, c, ink] = p
  const rand = seeded(seed)
  const tiles = Array.from({ length: 36 }, (_, i) => {
    const x = (i % 6) * 134, y = Math.floor(i / 6) * 134
    const fill = [a, b, c, ink][Math.floor(rand() * 4)]
    const corner = Math.floor(rand() * 4)
    const cx = x + (corner % 2) * 134, cy = y + Math.floor(corner / 2) * 134
    return `<clipPath id="t${i}"><rect x="${x}" y="${y}" width="134" height="134"/></clipPath><circle cx="${cx}" cy="${cy}" r="134" fill="${fill}" clip-path="url(#t${i})"/>`
  }).join('')
  return finish(804, 804, p, `<rect width="804" height="804" fill="${bg}"/>${tiles}`)
}

export function brandBoard(p: Palette, name: string): Art {
  const [bg, a, b, c, ink] = p
  return finish(1200, 800, p, `
    <rect width="1200" height="800" fill="${bg}"/>
    <rect x="40" y="40" width="540" height="440" rx="28" fill="${a}"/>
    <circle cx="250" cy="260" r="70" fill="${bg}"/><rect x="250" y="190" width="140" height="140" fill="${bg}"/><circle cx="390" cy="260" r="70" fill="${a}"/>
    <rect x="620" y="40" width="540" height="200" rx="28" fill="${ink}"/>
    <text x="664" y="170" ${sans} font-size="88" font-weight="700" letter-spacing="-4" fill="${bg}">${name}</text>
    ${[a, b, c, ink].map((fill, i) => `<rect x="${620 + i * 138}" y="280" width="126" height="200" rx="22" fill="${fill}"/>`).join('')}
    <rect x="40" y="520" width="700" height="240" rx="28" fill="${ink}" opacity=".06"/>
    <text x="84" y="676" ${serif} font-size="150" fill="${ink}">Aa Bb Cc</text>
    <rect x="780" y="520" width="380" height="240" rx="28" fill="${b}"/>
    ${[0, 1, 2, 3, 4].map(i => `<rect x="${830 + i * 60}" y="${590 + (i % 2) * 40}" width="36" height="${110 - (i % 2) * 40}" rx="18" fill="${bg}"/>`).join('')}
  `)
}

export function landing(p: Palette, headline: [string, string]): Art {
  const [bg, a, b, c, ink] = p
  return finish(1200, 900, p, `
    <rect width="1200" height="900" fill="${bg}"/>
    <circle cx="70" cy="58" r="16" fill="${ink}"/>
    ${lines(820, 52, [70, 70, 70], 0, 12, ink, 0)}
    ${[0, 1, 2].map(i => `<rect x="${800 + i * 96}" y="52" width="64" height="12" rx="6" fill="${ink}" opacity=".45"/>`).join('')}
    <rect x="1080" y="38" width="80" height="40" rx="20" fill="${ink}"/>
    <text x="60" y="290" ${serif} font-size="120" letter-spacing="-4" fill="${ink}">${headline[0]}</text>
    <text x="60" y="410" ${serif} font-size="120" font-style="italic" letter-spacing="-4" fill="${ink}">${headline[1]}</text>
    ${lines(60, 470, [420, 330], 30, 14, ink, 0.4)}
    <rect x="60" y="560" width="190" height="60" rx="30" fill="${a}"/>
    <rect x="640" y="470" width="520" height="430" rx="32" fill="${b}"/>
    <circle cx="900" cy="700" r="150" fill="${c}"/>
    <rect x="60" y="720" width="540" height="180" rx="32" fill="${a}" opacity=".3"/>
  `)
}

export function editorial(p: Palette, numeral: string): Art {
  const [bg, a, b, , ink] = p
  return finish(1100, 760, p, `
    <rect width="1100" height="760" fill="${bg}"/>
    <rect x="549" y="0" width="2" height="760" fill="${ink}" opacity=".12"/>
    <text x="50" y="330" ${serif} font-size="340" fill="${a}">${numeral}</text>
    ${lines(56, 400, [420, 380, 430, 300], 30, 12, ink, 0.75)}
    ${lines(56, 560, [200, 190, 205, 160, 180], 24, 8, ink, 0.35)}
    ${lines(290, 560, [200, 180, 205, 190, 120], 24, 8, ink, 0.35)}
    <rect x="600" y="50" width="450" height="520" fill="${b}"/>
    <ellipse cx="825" cy="360" rx="130" ry="170" fill="${ink}" opacity=".85"/>
    <circle cx="825" cy="230" r="80" fill="${a}"/>
    ${lines(600, 610, [300, 240], 26, 10, ink, 0.5)}
  `)
}

export function packaging(p: Palette, label: string): Art {
  const [bg, a, b, c, ink] = p
  return finish(800, 1000, p, `
    <rect width="800" height="1000" fill="${bg}"/>
    <rect y="760" width="800" height="240" fill="${c}"/>
    <ellipse cx="400" cy="800" rx="250" ry="30" fill="#000000" opacity=".15"/>
    <rect x="345" y="170" width="110" height="80" rx="10" fill="${ink}"/>
    <path d="M330 250 H470 Q560 300 560 400 V760 Q560 800 520 800 H280 Q240 800 240 760 V400 Q240 300 330 250Z" fill="${a}"/>
    <rect x="240" y="450" width="320" height="230" fill="${bg}"/>
    <text x="400" y="560" ${serif} font-size="64" text-anchor="middle" fill="${ink}">${label}</text>
    <rect x="330" y="600" width="140" height="4" fill="${ink}"/>
    <circle cx="400" cy="640" r="12" fill="${b}"/>
    <path d="M270 300 Q250 340 256 420" fill="none" stroke="#ffffff" stroke-width="10" stroke-linecap="round" opacity=".4"/>
  `)
}

const heavy = `font-family="Impact, 'Arial Black', 'Helvetica Neue', Arial, sans-serif" font-weight="900"`
const mono = `font-family="'Courier New', Courier, monospace" font-weight="700"`

export type SoftKind = 'player' | 'dial' | 'keys' | 'glass' | 'toggles' | 'drops' | 'icons'

const softDefs = (p: Palette) => `<defs>
  <filter id="up" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="16" dy="16" stdDeviation="16" flood-color="${p[3]}" flood-opacity=".9"/><feDropShadow dx="-16" dy="-16" stdDeviation="16" flood-color="#ffffff"/></filter>
  <filter id="lift" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="7" dy="7" stdDeviation="7" flood-color="${p[3]}" flood-opacity=".9"/><feDropShadow dx="-7" dy="-7" stdDeviation="7" flood-color="#ffffff"/></filter>
  <filter id="haze" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="70"/></filter>
  <filter id="fuzz" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter>
  <linearGradient id="dent" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p[3]}"/><stop offset="1" stop-color="#ffffff"/></linearGradient>
  <linearGradient id="liq" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p[1]}"/><stop offset="1" stop-color="${p[2]}"/></linearGradient>
  <linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".8"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>
  <linearGradient id="pane" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".62"/><stop offset="1" stop-color="#ffffff" stop-opacity=".16"/></linearGradient>
</defs>`

const raised = (base: string, x: number, y: number, w: number, h: number, r: number, filter = 'up') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${base}" filter="url(#${filter})"/>`
const knob = (base: string, cx: number, cy: number, r: number, filter = 'up') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${base}" filter="url(#${filter})"/>`
const dent = (base: string, x: number, y: number, w: number, h: number, r: number) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="url(#dent)"/><rect x="${x + 7}" y="${y + 7}" width="${w - 10}" height="${h - 10}" rx="${Math.max(0, r - 5)}" fill="${base}" filter="url(#fuzz)" opacity=".8"/>`
const drop = (cx: number, cy: number, rx: number, ry = rx, rotate = 0) => `<g transform="rotate(${rotate} ${cx} ${cy})"><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#liq)" filter="url(#lift)"/><ellipse cx="${cx}" cy="${cy - ry * 0.42}" rx="${rx * 0.72}" ry="${ry * 0.46}" fill="url(#gloss)"/><ellipse cx="${cx - rx * 0.36}" cy="${cy - ry * 0.52}" rx="${rx * 0.13}" ry="${ry * 0.08}" fill="#ffffff" opacity=".9" transform="rotate(-30 ${cx - rx * 0.36} ${cy - ry * 0.52})"/></g>`

export function soft(p: Palette, kind: SoftKind): Art {
  const [base, , , , ink] = p
  const scenes: Record<SoftKind, () => [number, number, string]> = {
    player: () => [900, 1100, `
      ${knob(base, 120, 120, 46, 'lift')}${knob(base, 780, 120, 46, 'lift')}
      <path d="M128 100 L108 120 L128 140" fill="none" stroke="${ink}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" opacity=".7"/>
      ${[0, 1, 2].map(i => `<circle cx="${760 + i * 20}" cy="120" r="5" fill="${ink}" opacity=".7"/>`).join('')}
      ${knob(base, 450, 420, 236)}
      <circle cx="450" cy="420" r="172" fill="url(#dent)"/><circle cx="453" cy="423" r="160" fill="${base}" filter="url(#fuzz)" opacity=".85"/>
      ${drop(450, 420, 104)}
      ${lines(300, 712, [300], 0, 24, ink, 0.8)}${lines(360, 760, [180], 0, 16, ink, 0.4)}
      ${dent(base, 150, 836, 600, 26, 13)}<rect x="154" y="840" width="330" height="18" rx="9" fill="url(#liq)"/>${knob(base, 484, 849, 28, 'lift')}
      ${knob(base, 262, 980, 58, 'lift')}${knob(base, 638, 980, 58, 'lift')}
      <circle cx="450" cy="980" r="78" fill="url(#liq)" filter="url(#up)"/><ellipse cx="450" cy="948" rx="56" ry="34" fill="url(#gloss)"/>
      <path d="M436 950 V1010 L484 980Z" fill="#ffffff"/>
      <path d="M276 958 V1002 L242 980Z M624 958 V1002 L658 980Z" fill="${ink}" opacity=".7"/>`],
    dial: () => [900, 900, `
      ${knob(base, 450, 400, 280)}
      <circle cx="450" cy="400" r="206" fill="none" stroke="url(#dent)" stroke-width="40"/>
      <circle cx="450" cy="400" r="206" fill="none" stroke="url(#liq)" stroke-width="28" stroke-linecap="round" stroke-dasharray="780 1300" transform="rotate(135 450 400)"/>
      ${knob(base, 450, 400, 142, 'lift')}
      <text x="450" y="436" ${sans} font-size="104" font-weight="300" text-anchor="middle" fill="${ink}">21°</text>
      ${raised(base, 130, 730, 290, 104, 52, 'lift')}${raised(base, 480, 730, 290, 104, 52, 'lift')}
      <circle cx="190" cy="782" r="20" fill="url(#liq)"/>${lines(228, 773, [130], 0, 18, ink, 0.7)}
      <circle cx="540" cy="782" r="20" fill="${ink}" opacity=".3"/>${lines(578, 773, [110], 0, 18, ink, 0.45)}`],
    keys: () => [1000, 760, Array.from({ length: 12 }, (_, i) => {
      const x = 85 + (i % 4) * 220, y = 75 + Math.floor(i / 4) * 220
      const glyph = i % 3 === 0 ? `<circle cx="${x + 85}" cy="${y + 85}" r="22" fill="none" stroke="${ink}" stroke-width="9" opacity=".65"/>` : i % 3 === 1 ? lines(x + 50, y + 77, [70], 0, 16, ink, 0.65) : `<path d="M${x + 60} ${y + 60} L${x + 110} ${y + 110} M${x + 110} ${y + 60} L${x + 60} ${y + 110}" stroke="${ink}" stroke-width="9" stroke-linecap="round" opacity=".65"/>`
      if (i === 5) return `${dent(base, x, y, 170, 170, 46)}${glyph}`
      if (i === 10) return `<rect x="${x}" y="${y}" width="170" height="170" rx="46" fill="url(#liq)" filter="url(#up)"/><rect x="${x + 16}" y="${y + 10}" width="138" height="78" rx="38" fill="url(#gloss)"/><path d="M${x + 58} ${y + 88} L${x + 80} ${y + 110} L${x + 116} ${y + 66}" fill="none" stroke="#ffffff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>`
      return `${raised(base, x, y, 170, 170, 46)}${glyph}`
    }).join('')],
    glass: () => [1100, 800, `
      <circle cx="260" cy="240" r="230" fill="${p[1]}" filter="url(#haze)"/><circle cx="820" cy="560" r="260" fill="${p[2]}" filter="url(#haze)"/><circle cx="760" cy="150" r="140" fill="#ffffff" filter="url(#haze)" opacity=".8"/>
      ${drop(250, 610, 120, 96, -18)}${drop(905, 210, 84)}
      <rect x="150" y="130" width="540" height="340" rx="52" fill="url(#pane)" stroke="#ffffff" stroke-opacity=".85" stroke-width="2.5"/>
      <rect x="170" y="142" width="500" height="120" rx="44" fill="url(#gloss)" opacity=".55"/>
      <circle cx="232" cy="222" r="34" fill="#ffffff" opacity=".85"/>${lines(290, 200, [220, 150], 34, 16, '#ffffff', 0.9)}
      ${lines(200, 320, [440, 380, 300], 38, 14, '#ffffff', 0.6)}
      <rect x="520" y="400" width="430" height="270" rx="52" fill="url(#pane)" stroke="#ffffff" stroke-opacity=".85" stroke-width="2.5"/>
      ${[0, 1, 2, 3].map(i => `<rect x="${570 + i * 86}" y="${620 - [70, 120, 92, 150][i]}" width="46" height="${[70, 120, 92, 150][i]}" rx="23" fill="#ffffff" opacity="${i === 3 ? 0.95 : 0.6}"/>`).join('')}
      <rect x="330" y="700" width="440" height="72" rx="36" fill="url(#pane)" stroke="#ffffff" stroke-opacity=".85" stroke-width="2.5"/>
      ${[0, 1, 2, 3].map(i => `<circle cx="${400 + i * 100}" cy="736" r="${i === 1 ? 20 : 12}" fill="#ffffff" opacity="${i === 1 ? 0.95 : 0.6}"/>`).join('')}`],
    toggles: () => [900, 700, `
      ${raised(base, 90, 80, 720, 540, 64)}
      ${[0, 1, 2].map(i => {
        const y = 150 + i * 150, on = i !== 2
        return `<circle cx="180" cy="${y + 50}" r="30" fill="${on ? 'url(#liq)' : ink}" opacity="${on ? 1 : 0.25}"/>${lines(236, y + 30, [230 - i * 40, 140], 30, 14, ink, 0.6)}
          ${dent(base, 570, y + 8, 164, 84, 42)}${on ? `<rect x="576" y="${y + 14}" width="152" height="72" rx="36" fill="url(#liq)"/>` : ''}
          ${knob(base, on ? 692 : 612, y + 50, 31, 'lift')}`
      }).join('')}`],
    drops: () => [800, 1000, `
      ${knob(base, 400, 470, 300)}
      <circle cx="400" cy="470" r="232" fill="url(#dent)"/><circle cx="403" cy="473" r="220" fill="${base}" filter="url(#fuzz)" opacity=".85"/>
      ${drop(340, 420, 150, 132, -24)}${drop(500, 540, 104, 92, 20)}${drop(520, 350, 46)}${drop(300, 610, 34)}
      ${drop(150, 880, 54, 46, -12)}${drop(660, 860, 78, 66, 16)}${drop(420, 900, 30)}`],
    icons: () => [1000, 1000, Array.from({ length: 9 }, (_, i) => {
      const x = 100 + (i % 3) * 290, y = 100 + Math.floor(i / 3) * 290, cx = x + 110, cy = y + 110
      const glyph = [
        drop(cx, cy, 52),
        `<circle cx="${cx}" cy="${cy}" r="48" fill="none" stroke="url(#liq)" stroke-width="20"/>`,
        lines(cx - 50, cy - 34, [100, 70, 100], 28, 16, ink, 0.6),
        `<rect x="${cx - 52}" y="${cy - 52}" width="104" height="104" rx="30" fill="url(#liq)"/><rect x="${cx - 44}" y="${cy - 48}" width="88" height="50" rx="24" fill="url(#gloss)"/>`,
        `<path d="M${cx - 22} ${cy - 44} V${cy + 44} L${cx + 46} ${cy}Z" fill="${ink}" opacity=".6"/>`,
        `${drop(cx - 22, cy + 8, 40)}${drop(cx + 34, cy - 24, 24)}`,
        `<circle cx="${cx}" cy="${cy}" r="54" fill="url(#dent)"/><circle cx="${cx + 3}" cy="${cy + 3}" r="44" fill="${base}" filter="url(#fuzz)" opacity=".85"/>`,
        `<path d="M${cx - 46} ${cy + 20} Q${cx - 20} ${cy - 60} ${cx} ${cy} T${cx + 46} ${cy - 20}" fill="none" stroke="url(#liq)" stroke-width="20" stroke-linecap="round"/>`,
        `<circle cx="${cx - 28}" cy="${cy}" r="14" fill="${ink}" opacity=".6"/><circle cx="${cx + 28}" cy="${cy}" r="14" fill="url(#liq)"/>`
      ][i]
      return `${raised(base, x, y, 220, 220, 66)}${glyph}`
    }).join('')]
  }
  const [width, height, body] = scenes[kind]()
  return finish(width, height, p, `${softDefs(p)}<rect width="${width}" height="${height}" fill="${base}"/>${body}`)
}

export type BrutalKind = 'poster' | 'site' | 'stack' | 'table' | 'flyer'

const shout = (x: number, y: number, width: number, size: number, text: string, fill: string, extra = '') =>
  `<text x="${x}" y="${y}" ${heavy} font-size="${size}" textLength="${width}" lengthAdjust="spacingAndGlyphs" fill="${fill}" ${extra}>${text}</text>`
const typed = (x: number, y: number, size: number, text: string, fill: string, extra = '') => `<text x="${x}" y="${y}" ${mono} font-size="${size}" fill="${fill}" ${extra}>${text}</text>`
const hard = (x: number, y: number, w: number, h: number, fill: string, ink: string, offset = 14) =>
  `<rect x="${x + offset}" y="${y + offset}" width="${w}" height="${h}" fill="${ink}"/><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${ink}" stroke-width="8"/>`

export function brutal(p: Palette, kind: BrutalKind, words: [string, string, string]): Art {
  const [bg, a, b, c, ink] = p
  const scenes: Record<BrutalKind, () => [number, number, string]> = {
    poster: () => [700, 1000, `
      <rect width="700" height="1000" fill="${a}"/>
      <rect x="0" y="0" width="700" height="110" fill="${ink}"/>${typed(40, 68, 30, 'OPEN STUDIO / HALL 4 / FREE', bg)}
      ${shout(36, 370, 628, 280, words[0], ink)}${shout(36, 620, 628, 280, words[1], ink)}
      <rect x="0" y="660" width="700" height="250" fill="${b}"/>${shout(36, 880, 628, 280, words[2], bg)}
      ${typed(40, 962, 28, 'FRI 14.03 TO SUN 16.03', ink)}<rect x="560" y="930" width="100" height="40" fill="${ink}"/>
      <rect x="8" y="8" width="684" height="984" fill="none" stroke="${ink}" stroke-width="16"/>`],
    site: () => [1200, 800, `
      <rect width="1200" height="800" fill="${bg}"/>
      ${typed(40, 62, 30, 'INDEX', ink)}${typed(560, 62, 30, 'WORK', ink, 'text-decoration="underline"')}${typed(720, 62, 30, 'TEXTS', ink, 'text-decoration="underline"')}${typed(900, 62, 30, 'CONTACT', ink, 'text-decoration="underline"')}
      <rect x="0" y="100" width="1200" height="8" fill="${ink}"/><rect x="756" y="100" width="8" height="580" fill="${ink}"/><rect x="756" y="400" width="444" height="8" fill="${ink}"/>
      ${shout(36, 300, 690, 210, words[0], ink)}${shout(36, 480, 690, 210, words[1], ink)}${shout(36, 660, 690, 210, words[2], a)}
      <rect x="764" y="108" width="436" height="292" fill="${b}"/>${typed(800, 180, 34, '(01) ARCHIVE', bg)}${typed(800, 230, 34, '(02) SHOP', bg)}${typed(800, 280, 34, '(03) ABOUT', bg)}
      ${typed(800, 470, 26, 'No cookies. No carousel.', ink)}${typed(800, 506, 26, 'Just the work.', ink)}
      ${hard(800, 560, 300, 80, c, ink, 10)}${typed(832, 612, 32, 'ENTER -&gt;', ink)}
      <rect x="0" y="680" width="1200" height="120" fill="${ink}"/>${shout(30, 778, 1140, 110, `${words[0]} ${words[1]} ${words[2]} ${words[0]}`, c)}`],
    stack: () => [900, 900, `
      <rect width="900" height="900" fill="${a}"/>
      ${[0, 1, 2, 3].map(i => shout(40, 212 + i * 212, 820, 212, words[i % 3], i % 2 ? 'none' : ink, i % 2 ? `stroke="${ink}" stroke-width="7"` : '')).join('')}
      <g transform="rotate(-7 640 560)">${hard(470, 520, 330, 96, bg, ink, 14)}${typed(496, 584, 44, 'VOL. 3 / 25', ink)}</g>
      <rect x="8" y="8" width="884" height="884" fill="none" stroke="${ink}" stroke-width="16"/>`],
    table: () => [1000, 760, `
      <rect width="1000" height="760" fill="${bg}"/>
      ${shout(40, 190, 920, 190, words[0], ink)}
      <rect x="40" y="220" width="920" height="12" fill="${ink}"/>
      ${[0, 1, 2, 3, 4].map(i => {
        const y = 232 + i * 96, hot = i === 2
        return `${hot ? `<rect x="40" y="${y}" width="920" height="96" fill="${a}"/>` : ''}
          ${typed(60, y + 64, 44, ['09:00', '11:30', '13:00', '15:15', '18:00'][i], ink)}
          <text x="270" y="${y + 68}" ${heavy} font-size="56" fill="${ink}">${[words[1], words[2], 'LUNCH', words[1], 'CLOSE'][i]}</text>
          ${typed(790, y + 64, 44, ['H4', 'H1', '--', 'H2', 'H4'][i], ink)}
          <rect x="40" y="${y + 92}" width="920" height="${i === 4 ? 12 : 4}" fill="${ink}"/>`
      }).join('')}
      <rect x="8" y="8" width="984" height="744" fill="none" stroke="${ink}" stroke-width="16"/>`],
    flyer: () => [800, 1000, `
      <rect width="800" height="1000" fill="${bg}"/>
      ${hard(50, 60, 470, 300, c, ink, 18)}${shout(80, 250, 410, 190, words[0], ink)}
      ${hard(300, 330, 440, 260, b, ink, 18)}${shout(330, 520, 380, 190, words[1], bg)}
      <polygon points="${Array.from({ length: 24 }, (_, i) => { const r = i % 2 ? 92 : 132, t = i * Math.PI / 12; return `${Math.round(150 + r * Math.cos(t))},${Math.round(520 + r * Math.sin(t))}` }).join(' ')}" fill="${a}" stroke="${ink}" stroke-width="8"/>
      ${typed(104, 536, 46, 'NEW', ink)}
      <path d="M560 660 H700 V600 L780 700 L700 800 V740 H560Z" fill="${a}" stroke="${ink}" stroke-width="8"/>
      ${shout(50, 900, 480, 230, words[2], ink)}
      ${typed(54, 956, 28, 'PRINTED ON WHATEVER WAS LEFT', ink)}
      <rect x="8" y="8" width="784" height="984" fill="none" stroke="${ink}" stroke-width="16"/>`]
  }
  const [width, height, body] = scenes[kind]()
  return finish(width, height, p, body)
}

export interface Clip extends Art { playing: string }

export type ClipKind = 'desk' | 'liquid' | 'type'

export function clip(p: Palette, kind: ClipKind): Clip {
  const [bg, a, b, c, ink] = p
  const scenes: Record<ClipKind, (move: (animation: string) => string) => [number, number, string]> = {
    desk: move => [1280, 720, `
      <rect width="1280" height="720" fill="${bg}"/>
      <rect x="90" y="60" width="330" height="330" fill="#ffffff" opacity=".7"/><rect x="250" y="60" width="10" height="330" fill="${bg}"/><rect x="90" y="220" width="330" height="10" fill="${bg}"/>
      <rect x="700" y="90" width="150" height="190" fill="${ink}" opacity=".9"/><rect x="714" y="104" width="122" height="162" fill="${bg}"/><circle cx="775" cy="170" r="36" fill="${a}"/><rect x="714" y="206" width="122" height="60" fill="${b}"/>
      <rect x="940" y="120" width="250" height="16" fill="${c}"/>${[0, 1, 2, 3, 4].map(i => `<rect x="${960 + i * 40}" y="${[60, 44, 70, 52, 64][i]}" width="28" height="${120 - [60, 44, 70, 52, 64][i]}" fill="${[a, ink, b, c, a][i]}" opacity=".85"/>`).join('')}
      <rect x="0" y="520" width="1280" height="200" fill="${c}"/><rect x="0" y="520" width="1280" height="18" fill="${ink}" opacity=".18"/>
      <rect x="470" y="260" width="400" height="236" rx="14" fill="${ink}"/><rect x="484" y="274" width="372" height="208" rx="6" fill="#f7f1e8"/>
      <rect x="500" y="290" width="150" height="176" rx="6" fill="${a}">${move(`<animate attributeName="height" values="176;96;176" dur="6s" repeatCount="indefinite"/>`)}</rect>
      <rect x="664" y="290" width="176" height="80" rx="6" fill="${b}">${move(`<animate attributeName="width" values="176;90;176" dur="5s" repeatCount="indefinite"/>`)}</rect>
      ${lines(664, 390, [176, 130, 150], 26, 10, ink, 0.4)}
      <rect x="650" y="496" width="40" height="30" fill="${ink}"/><rect x="590" y="516" width="160" height="12" rx="6" fill="${ink}"/>
      <path d="M1010 520 V330 Q1010 270 950 270" fill="none" stroke="${ink}" stroke-width="10"/><path d="M900 270 H970 L996 340 H874Z" fill="${a}"/>
      <path d="M874 340 H996 L1090 520 H780Z" fill="#fff3c9" opacity=".3">${move(`<animate attributeName="opacity" values=".3;.45;.3" dur="4s" repeatCount="indefinite"/>`)}</path>
      <rect x="170" y="440" width="84" height="84" rx="12" fill="${ink}" opacity=".88"/>
      <g>${move(`<animateTransform attributeName="transform" type="rotate" values="-3 212 440;4 212 440;-3 212 440" dur="5s" repeatCount="indefinite"/>`)}${[-44, -16, 14, 42].map((r, i) => `<ellipse cx="212" cy="350" rx="22" ry="96" fill="${i % 2 ? b : a}" transform="rotate(${r} 212 440)" opacity=".92"/>`).join('')}</g>
      <rect x="1080" y="468" width="60" height="56" rx="10" fill="#ffffff"/><path d="M1140 482 q28 12 0 28" fill="none" stroke="#ffffff" stroke-width="8"/>
      <path d="M420 60 L760 720 H250 L90 60Z" fill="#ffffff" opacity=".2">${move(`<animateTransform attributeName="transform" type="translate" values="-140 0;260 0;-140 0" dur="9s" repeatCount="indefinite"/>`)}</path>`],
    liquid: move => [1000, 1000, `
      ${softDefs(p)}<rect width="1000" height="1000" fill="${bg}"/>
      ${knob(bg, 500, 500, 360)}
      <circle cx="500" cy="500" r="280" fill="url(#dent)"/><circle cx="503" cy="503" r="268" fill="${bg}" filter="url(#fuzz)" opacity=".85"/>
      <g>${move(`<animateTransform attributeName="transform" type="rotate" values="0 500 500;360 500 500" dur="10s" repeatCount="indefinite"/>`)}
        <ellipse cx="500" cy="500" rx="170" ry="150" fill="url(#liq)" filter="url(#lift)">${move(`<animate attributeName="rx" values="170;140;190;170" dur="4s" repeatCount="indefinite"/><animate attributeName="ry" values="150;185;135;150" dur="4s" repeatCount="indefinite"/>`)}</ellipse>
        <circle cx="690" cy="420" r="52" fill="url(#liq)" filter="url(#lift)">${move(`<animate attributeName="cx" values="690;640;690" dur="3s" repeatCount="indefinite"/>`)}</circle>
        <circle cx="350" cy="660" r="34" fill="url(#liq)" filter="url(#lift)">${move(`<animate attributeName="cy" values="660;620;660" dur="2.4s" repeatCount="indefinite"/>`)}</circle>
      </g>
      <ellipse cx="470" cy="430" rx="110" ry="60" fill="url(#gloss)"/><ellipse cx="420" cy="410" rx="22" ry="12" fill="#ffffff" opacity=".9" transform="rotate(-30 420 410)"/>
      ${knob(bg, 140, 880, 44, 'lift')}${knob(bg, 860, 880, 44, 'lift')}${lines(380, 870, [240], 0, 20, ink, 0.5)}`],
    type: move => [800, 1000, `
      <rect width="800" height="1000" fill="${ink}"/>
      ${[0, 1, 2, 3, 4].map(i => `<g>${move(`<animateTransform attributeName="transform" type="translate" values="${i % 2 ? '-400 0;0 0' : '0 0;-400 0'}" dur="${5 + i}s" repeatCount="indefinite"/>`)}
        ${i === 2 ? `<rect x="-20" y="${i * 200}" width="1700" height="200" fill="${a}"/>` : ''}
        ${[0, 1, 2, 3].map(n => shout(n * 400 - (i % 2) * 180, 178 + i * 200, 370, 215, ['LOUD', 'RAW', 'FLAT', 'HARD', 'LOUD'][i], i === 2 ? ink : i % 2 ? 'none' : bg, i % 2 && i !== 2 ? `stroke="${bg}" stroke-width="6"` : '')).join('')}</g>`).join('')}
      <rect x="8" y="8" width="784" height="984" fill="none" stroke="${b}" stroke-width="16"/>`]
  }
  const [width, height, still] = scenes[kind](() => '')
  return { ...finish(width, height, p, still), playing: finish(width, height, p, scenes[kind](animation => animation)[2]).src }
}

export function followCard(p: Palette): Art {
  const [bg, a, b, c, ink] = p
  const people: [string, string, string, string][] = [['NH', 'Noor Haddad', '@noorhaddad', a], ['PdW', 'Pim de Wit', '@pimdewit', b], ['AM', 'Aiko Mori', '@aikomori', c]]
  return finish(720, 560, p, `
    <rect width="720" height="560" rx="24" fill="${bg}"/>
    <text x="44" y="86" ${sans} font-size="38" font-weight="800" fill="${ink}">Who to follow</text>
    ${people.map(([initials, name, handle, tone], i) => `
      <circle cx="88" cy="${190 + i * 140}" r="44" fill="${tone}"/>
      <text x="88" y="${202 + i * 140}" ${sans} font-size="30" font-weight="700" fill="${bg}" text-anchor="middle">${initials}</text>
      <text x="158" y="${182 + i * 140}" ${sans} font-size="32" font-weight="700" fill="${ink}">${name}</text>
      <text x="158" y="${222 + i * 140}" ${sans} font-size="30" fill="${ink}" opacity=".6">${handle}</text>
      <rect x="500" y="${154 + i * 140}" width="176" height="72" rx="36" fill="${ink}"/>
      <text x="588" y="${202 + i * 140}" ${sans} font-size="30" font-weight="700" fill="${bg}" text-anchor="middle">Follow</text>`).join('')}`)
}

export function flowScreen(p: Palette, step: 0 | 1 | 2): Art {
  const [bg, a, , c, ink] = p
  const bar = (i: number) => `<rect x="${470 + i * 116}" y="250" width="108" height="5" rx="2.5" fill="${i <= step ? a : c}"/>`
  const button = (y: number, label: string) => `<rect x="470" y="${y}" width="340" height="48" rx="24" fill="${a}"/><text x="640" y="${y + 31}" ${sans} font-size="17" font-weight="700" fill="#ffffff" text-anchor="middle">${label}</text>`
  const field = (y: number, label: string, value: string) => `<text x="470" y="${y}" ${sans} font-size="13" font-weight="700" fill="${ink}">${label}</text><rect x="470" y="${y + 12}" width="340" height="46" rx="8" fill="#ffffff" stroke="${c}" stroke-width="2"/><text x="486" y="${y + 41}" ${sans} font-size="16" fill="${ink}">${value}</text>`
  const bodies = [
    `<text x="470" y="302" ${sans} font-size="26" font-weight="700" fill="${ink}">Create your account</text>${field(340, 'Email', 'maren@marenokafor.example')}${field(426, 'Password', '••••••••••••')}${button(512, 'Continue')}`,
    `<text x="470" y="302" ${sans} font-size="26" font-weight="700" fill="${ink}">Choose a plan</text>
      <rect x="470" y="330" width="340" height="52" rx="8" fill="#ffffff" stroke="${a}" stroke-width="3"/><text x="486" y="362" ${sans} font-size="16" font-weight="700" fill="${ink}">Solo</text><text x="794" y="362" ${sans} font-size="16" fill="${ink}" text-anchor="end">Free</text>
      <rect x="470" y="398" width="340" height="52" rx="8" fill="#ffffff" stroke="${c}" stroke-width="2"/><text x="486" y="430" ${sans} font-size="16" font-weight="700" fill="${ink}">Studio</text><text x="794" y="430" ${sans} font-size="16" fill="${ink}" text-anchor="end">9 euros a month</text>${button(476, 'Continue')}`,
    `<text x="470" y="302" ${sans} font-size="26" font-weight="700" fill="${ink}">You’re in</text><text x="470" y="344" ${sans} font-size="16" fill="${ink}" opacity=".7">Your first budget is ready.</text>${button(372, 'Open my budget')}`
  ]
  return finish(1280, 800, p, `
    <rect width="1280" height="800" fill="${bg}"/>
    <text x="44" y="64" ${sans} font-size="20" font-weight="800" fill="${ink}">Pocketful</text>
    <rect x="438" y="212" width="404" height="${[390, 350, 250][step]}" rx="16" fill="#ffffff"/>
    ${bar(0)}${bar(1)}${bar(2)}${bodies[step]}`)
}

export function swatch(colors: readonly HexColor[]): Art {
  const band = 480 / colors.length
  const svg = colors.map((color, i) => `<rect x="${i * band}" width="${band + 1}" height="360" fill="${color}"/>`).join('')
  return { src: `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 360" width="480" height="360">${svg}</svg>`)}`, width: 480, height: 360, colors: [...colors] }
}
