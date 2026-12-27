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
