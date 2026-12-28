const WALL = '#dfe3d6'
const SAGE = '#8a9a7b'
const RUST = '#b5532e'
const OCHRE = '#e0a43a'
const WOOD = '#b89b7c'
const INK = '#2b2d28'
const CREAM = '#f3f1e6'

export const corner = {
  title: 'A corner for reading',
  source: 'fennandalder.example',
  url: 'https://fennandalder.example/journal/a-corner-for-reading',
  summary: 'A reading corner with a rust armchair, an ochre cushion and an arc lamp against a sage wall.',
  tags: ['interior', 'warm', 'office'],
  colors: [WALL, SAGE, RUST, WOOD, OCHRE],
  width: 900,
  height: 640
}

const leaf = (x, y, turn, fill) => `<path d="M${x} ${y} q-16 -58 0 -116 q16 58 0 116z" fill="${fill}" transform="rotate(${turn} ${x} ${y})"/>`

const cornerSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 640" width="900" height="640">
  <rect width="900" height="640" fill="${WALL}"/>
  <rect y="470" width="900" height="170" fill="${WOOD}"/>
  <rect y="462" width="900" height="10" fill="${CREAM}"/>
  <rect x="70" y="60" width="210" height="270" rx="4" fill="${CREAM}"/>
  <rect x="171" y="60" width="8" height="270" fill="${WALL}"/>
  <rect x="70" y="188" width="210" height="8" fill="${WALL}"/>
  <path d="M70 330 L280 330 L520 640 L190 640z" fill="${CREAM}" opacity=".28"/>
  <rect x="420" y="64" width="140" height="160" fill="${INK}"/>
  <rect x="432" y="76" width="116" height="136" fill="${CREAM}"/>
  <circle cx="490" cy="128" r="30" fill="${RUST}"/>
  <path d="M446 212 v-36 a44 44 0 0 1 88 0 v36z" fill="${SAGE}"/>
  <ellipse cx="470" cy="566" rx="330" ry="46" fill="#e3b9a0" opacity=".7"/>
  <path d="M812 560 V250 a120 120 0 0 0 -120 -120" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>
  <path d="M642 150 l50 -44 l40 62z" fill="${CREAM}" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
  <rect x="772" y="556" width="80" height="10" rx="5" fill="${INK}"/>
  <rect x="352" y="250" width="270" height="250" rx="46" fill="${RUST}"/>
  <rect x="318" y="372" width="74" height="150" rx="30" fill="#a2472a"/>
  <rect x="582" y="372" width="74" height="150" rx="30" fill="#a2472a"/>
  <rect x="372" y="410" width="230" height="96" rx="30" fill="#c4633a"/>
  <rect x="424" y="318" width="126" height="110" rx="24" fill="${OCHRE}" transform="rotate(-8 487 373)"/>
  <rect x="346" y="516" width="12" height="52" rx="4" fill="${INK}"/>
  <rect x="616" y="516" width="12" height="52" rx="4" fill="${INK}"/>
  <rect x="196" y="452" width="96" height="12" rx="6" fill="${INK}"/>
  <rect x="238" y="462" width="12" height="104" fill="${INK}"/>
  <rect x="210" y="560" width="68" height="8" rx="4" fill="${INK}"/>
  <path d="M220 452 q-10 -60 24 -70 q34 10 24 70z" fill="${SAGE}"/>
  ${leaf(244, 386, -24, '#c8553d')}${leaf(244, 386, 4, OCHRE)}${leaf(244, 386, 30, '#d98a5f')}
</svg>`

export const cornerSrc = `data:image/svg+xml;utf8,${encodeURIComponent(cornerSvg)}`

const block = (color, shape) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200"><rect width="300" height="200" fill="${color}"/>${shape}</svg>`)}`

const more = [
  ['Oak stool, oiled', block('#ece4d8', `<rect x="96" y="70" width="108" height="16" rx="8" fill="${WOOD}"/><rect x="108" y="86" width="10" height="84" fill="${INK}"/><rect x="182" y="86" width="10" height="84" fill="${INK}"/>`)],
  ['Linen shade', block('#e8d9c4', `<path d="M110 60 h80 l26 70 h-132z" fill="${CREAM}"/><rect x="146" y="130" width="8" height="52" fill="${INK}"/>`)],
  ['Wall shelf in ash', block('#d5dccb', `<rect x="50" y="110" width="200" height="12" fill="${WOOD}"/><rect x="74" y="64" width="22" height="46" fill="${RUST}"/><rect x="100" y="74" width="18" height="36" fill="${INK}"/><circle cx="200" cy="92" r="18" fill="${OCHRE}"/>`)]
]

export const siteMarkup = `
  <header class="chrome">
    <i></i><i></i><i></i>
    <span class="address">${corner.source}/journal</span>
  </header>
  <div class="page">
    <nav><b>Fenn &amp; Alder</b><span>Journal</span><span>Pieces</span><span>Studio</span><span>Visit</span></nav>
    <article>
      <div class="words">
        <h1>${corner.title}</h1>
        <p>One chair, one lamp and a wall the colour of dried sage. We kept the rest of the room out of the way.</p>
        <p class="quiet">Rust wool armchair with an ochre cushion. Arc lamp in black steel.</p>
      </div>
      <figure id="card">
        <img id="picture" src="${cornerSrc}" alt="">
        <figcaption>Studio flat, north light</figcaption>
      </figure>
    </article>
    <ul>${more.map(([name, src]) => `<li><img src="${src}" alt=""><span>${name}</span></li>`).join('')}</ul>
  </div>`

export async function cornerPng() {
  const image = new Image()
  image.src = cornerSrc
  await image.decode()
  const canvas = new OffscreenCanvas(corner.width, corner.height)
  canvas.getContext('2d').drawImage(image, 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return new Uint8Array(await blob.arrayBuffer())
}
