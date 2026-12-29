import { desktopMarkup, marqueeOver, pickUp } from './desktop.mjs'
import { PARTS, siteMarkup } from './site.mjs'
import { CARRY_BRAND_MARKS, LIBRARY_PAGE } from './staging.mjs'
import { cues } from './story.mjs'

const VIEW = { width: 1200, height: 607 }
const REST = { x: VIEW.width / 2, y: VIEW.height / 2, z: 1, rx: 0, ry: 0 }

const PILL = { x: VIEW.width / 2, y: VIEW.height - 48 }
const OFF_STAGE = { x: 4, y: VIEW.height + 60 }
const FLIGHT_MS = 520
const SAVED_CARD = 'follow'

const $ = (id) => document.getElementById(id)
const [library, button, overlayFrame, dockFrame] = ['library', 'button', 'overlay', 'dock'].map($)
const ease = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2)
const mix = (from, to, p) => from + (to - from) * p

let camera = { ...REST }
let cameraMove = null
let cursor = { x: 300, y: 640 }
let cursorMove = null
let pressedAt = null
let savedThumb = ''
const heard = { overlay: {}, dock: {} }

function bridge(name, known) {
  return new Proxy(known, {
    get: (own, key) => own[key] ?? (String(key).startsWith('on') ? (listener) => { heard[name][key] = listener; return () => {} } : () => {})
  })
}

const holds = ({ x, y, width, height }, point) => point.x >= x && point.x < x + width && point.y >= y && point.y < y + height

const overlay = bridge('overlay', {
  async picture() {
    const pen = new OffscreenCanvas(VIEW.width, VIEW.height).getContext('2d')
    pen.drawImage(await createImageBitmap(await (await fetch(await window.filmPicture())).blob()), 0, 0, VIEW.width, VIEW.height)
    const { data } = pen.getImageData(0, 0, VIEW.width, VIEW.height)
    for (let at = 0; at < data.length; at += 4) [data[at], data[at + 2]] = [data[at + 2], data[at]]
    return { ...VIEW, bgra: data }
  },
  partsAt: async (point) => PARTS.map((part) => ({ ...part, bounds: onStage($(part.id)) })).filter(({ bounds }) => holds(bounds, point)),
  save({ part }) {
    overlayFrame.classList.remove('is-live')
    heard.overlay.onFlight({ thumb: savedThumb, from: part.bounds, to: PILL })
    setTimeout(() => {
      heard.overlay.onClear()
      dockFrame.classList.remove('is-away')
      heard.dock.onView({ view: 'note', saved: { look: 'picture', thumb: savedThumb }, message: '' })
    }, FLIGHT_MS)
  }
})

const dock = bridge('dock', {})

window.filmCrumbs = () => {
  const silent = new Proxy({}, { get: () => () => {} })
  const capture = new Proxy({ button: silent, overlay, dock }, { get: (own, key) => own[key] ?? (() => {}) })
  return new Proxy({ platform: 'darwin', saveFiles: async () => [], capture }, { get: (own, key) => own[key] ?? library.contentWindow.crumbs?.[key] })
}

function onStage(element) {
  const { x, y, width, height } = element.getBoundingClientRect()
  return { x: (x - VIEW.width / 2) / camera.z + camera.x, y: (y - VIEW.height / 2) / camera.z + camera.y, width: width / camera.z, height: height / camera.z }
}

function pointOf(to) {
  if (!to.find) return to
  const { x, y, width, height } = onStage($(to.find))
  return { x: x + width * to.at[0], y: y + height * to.at[1] }
}

function dragOverButton(kind) {
  const data = new button.contentWindow.DataTransfer()
  data.items.add(new button.contentWindow.File(['screenshot'], 'Screenshot.png', { type: 'image/png' }))
  button.contentDocument.querySelector('.orb').dispatchEvent(new button.contentWindow.DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data }))
}

function goTo(place) {
  library.contentWindow.location.hash = place
}

function write(find) {
  const field = library.contentDocument.querySelector(find)
  field.spellcheck = false
  library.focus()
  field.focus()
}

const acts = {
  pile: () => $('desktop').classList.add('is-piling'),
  press() { pressedAt = { ...cursor } },
  pickUp() {
    pressedAt = null
    pickUp($('desktop'))
  },
  hoverButton: () => dragOverButton('dragenter'),
  drop() {
    $('desktop').querySelector('.carried').classList.add('is-dropped')
    dragOverButton('drop')
  },
  site() {
    for (const id of ['desktop', 'button']) $(id).classList.add('is-away')
    $('site').classList.remove('is-away')
    cursor = { x: 640, y: 560 }
  },
  capture() {
    overlayFrame.classList.add('is-live')
    heard.overlay.onOpen({ mode: 'part', size: VIEW, pointer: cursor, barCenter: PILL, buttonCenter: null, showsLetters: true, lastArea: null, pageThumbs: [] })
  },
  details() {
    for (const id of ['site', 'overlay', 'dock', 'cursor']) $(id).classList.add('is-away')
    $('crumbs').classList.remove('is-away')
    goTo(`#/?item=${SAVED_CARD}`)
    setTimeout(() => [...library.contentDocument.querySelectorAll('h2')].find((heading) => heading.textContent === 'Fonts').scrollIntoView(), 60)
  },
  search() {
    goTo('#/')
    setTimeout(write, 60, 'input[type="search"]')
  },
  chat() {
    goTo('#/chat')
    setTimeout(write, 60, 'textarea')
  },
  board: () => [...library.contentDocument.querySelectorAll('button')].find((found) => found.textContent === 'Open board').click()
}

function showCaption(words) {
  const line = $('caption').firstElementChild
  line.classList.add('is-away')
  setTimeout(() => {
    line.textContent = words
    line.classList.remove('is-away')
  }, line.textContent ? 160 : 0)
}

function begin(cue, inputs) {
  if (cue.caption) showCaption(cue.caption)
  if (cue.camera) {
    const to = { ...REST, ...cue.camera }
    if (!cue.over) camera = to
    cameraMove = cue.over ? { ...cue, from: camera, to } : null
  }
  if (cue.move) cursorMove = { ...cue, from: cursor, to: pointOf(cue.move) }
  if (cue.act) acts[cue.act]()
  if (cue.key) inputs.push({ key: cue.key })
  if (cue.click) inputs.push({ click: true })
}

function progress({ t: start, over, isEven }, t) {
  const p = Math.min(1, Math.max(0, (t - start) / over))
  return isEven ? p : ease(p)
}

let next = 0

function seek(t) {
  const inputs = []
  while (next < cues.length && cues[next].t <= t + 1e-6) begin(cues[next++], inputs)
  if (cameraMove) {
    const p = progress(cameraMove, t)
    const { from, to } = cameraMove
    camera = Object.fromEntries(Object.keys(REST).map((axis) => [axis, mix(from[axis], to[axis], p)]))
  }
  if (cursorMove) {
    const p = progress(cursorMove, t)
    const { from, to } = cursorMove
    cursor = { x: mix(from.x, to.x, p), y: mix(from.y, to.y, p) }
  }
  if (pressedAt) marqueeOver($('desktop'), pressedAt, cursor)
  const tilt = camera.rx || camera.ry ? ` rotateX(${camera.rx}deg) rotateY(${camera.ry}deg)` : ''
  $('world').style.transform = `translate(${VIEW.width / 2}px, ${VIEW.height / 2}px)${tilt} scale(${camera.z}) translate(${-camera.x}px, ${-camera.y}px)`
  for (const follower of [$('cursor'), $('desktop').querySelector('.carried')]) follower.style.translate = `${cursor.x}px ${cursor.y}px`
  const isCapturing = overlayFrame.classList.contains('is-live')
  const mouse = isCapturing ? { x: (cursor.x - camera.x) * camera.z + VIEW.width / 2, y: (cursor.y - camera.y) * camera.z + VIEW.height / 2 } : OFF_STAGE
  return { mouse, inputs }
}

function settled(check) {
  const { promise, resolve } = Promise.withResolvers()
  const look = () => (check() ? resolve() : setTimeout(look, 50))
  look()
  return promise
}

library.src = `${LIBRARY_PAGE}&theme=dark`
await settled(() => library.contentDocument?.querySelector('[data-index]'))
const { crumbs } = library.contentWindow
const { items } = await crumbs.query({})
const isScreenshot = ({ id, type, thumb }) => thumb && (type === 'image' || type === 'component') && !CARRY_BRAND_MARKS.includes(id)
await crumbs.moveToBin(items.filter((item) => !isScreenshot(item)).map(({ id }) => id))
$('desktop').innerHTML = desktopMarkup(items.filter(isScreenshot).map(({ thumb }) => thumb))
savedThumb = items.find(({ id }) => id === SAVED_CARD).thumb
$('site').innerHTML = siteMarkup(items.find(({ id }) => id === 'bedroom').thumb)
overlayFrame.src = '/capture.html#overlay'
dockFrame.src = '/capture.html#dock'
button.src = '/capture.html#button'
await settled(() => heard.overlay.onOpen && heard.dock.onView && button.contentDocument?.querySelector('.orb') && library.contentDocument?.querySelector('[data-index]'))
await document.fonts.ready

window.film = { seek, length: cues.at(-1).t }
