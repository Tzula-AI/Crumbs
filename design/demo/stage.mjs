import { corner, cornerPng, cornerSrc, siteMarkup } from './site.mjs'
import { CARRY_BRAND_MARKS, LIBRARY_PAGE } from './staging.mjs'
import { cues, OPENING } from './story.mjs'

const VIEW = { width: 1200, height: 607 }
const REST = { x: VIEW.width / 2, y: VIEW.height / 2, z: 1, rx: 0, ry: 0 }
const PILL = { x: VIEW.width / 2, y: VIEW.height - 48 }
const OFF_STAGE = { x: 4, y: VIEW.height + 60 }
const FLIGHT_MS = 520

const $ = (id) => document.getElementById(id)
const frames = { library: $('library'), overlay: $('overlay'), dock: $('dock') }
const ease = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2)
const mix = (from, to, p) => from + (to - from) * p

let camera = { ...REST }
let cameraMove = null
let cursor = { x: 980, y: 520 }
let cursorMove = null
let isPressed = false
let saved = null
const heard = { overlay: {}, dock: {} }

function bridge(name, known) {
  return new Proxy(known, {
    get: (own, key) => own[key] ?? (key.startsWith('on') ? (listener) => { heard[name][key] = listener; return () => {} } : () => {})
  })
}

const picturePart = () => ({ id: 'picture', name: 'Picture', kind: 'picture', bounds: worldRect($('picture')) })
const cardPart = () => ({ id: 'card', name: 'Card', kind: 'card', bounds: worldRect($('card')) })
const holds = ({ x, y, width, height }, point) => point.x >= x && point.x < x + width && point.y >= y && point.y < y + height

const overlay = bridge('overlay', {
  async picture() {
    const pen = new OffscreenCanvas(VIEW.width, VIEW.height).getContext('2d')
    pen.drawImage(await createImageBitmap(await (await fetch(await window.filmPicture())).blob()), 0, 0, VIEW.width, VIEW.height)
    const { data } = pen.getImageData(0, 0, VIEW.width, VIEW.height)
    for (let at = 0; at < data.length; at += 4) [data[at], data[at + 2]] = [data[at + 2], data[at]]
    return { ...VIEW, bgra: data }
  },
  async partsAt(point) {
    return [picturePart(), cardPart()].filter(({ bounds }) => holds(bounds, point))
  },
  save({ part }) {
    frames.overlay.classList.remove('is-live')
    heard.overlay.onFlight({ thumb: cornerSrc, from: part.bounds, to: PILL })
    void keep()
    setTimeout(() => {
      heard.overlay.onClear()
      frames.dock.classList.remove('is-away')
      heard.dock.onView({ view: 'note', saved: { look: 'picture', thumb: cornerSrc }, message: '' })
      frames.dock.focus()
    }, FLIGHT_MS)
  }
})

const dock = bridge('dock', {
  changeDraft({ note }) {
    if (saved) saved.note = note
  },
  closeNote() {
    heard.dock.onView({ view: 'saved' })
  },
  dismiss() {
    frames.dock.classList.add('is-away')
  }
})

async function keep() {
  const { crumbs } = frames.library.contentWindow
  saved = await crumbs.save({ kind: 'image', bytes: await cornerPng(), pageTitle: corner.title, source: corner.source, pageUrl: corner.url })
  Object.assign(saved, { tags: corner.tags, colorsByDominance: corner.colors, aiSummary: corner.summary })
}

window.filmCrumbs = () => new Proxy({ platform: 'darwin', capture: { overlay, dock, showProblem() {} } }, {
  get: (own, key) => own[key] ?? frames.library.contentWindow.crumbs?.[key]
})

function fromScreen({ x, y, width, height }) {
  return { x: (x - VIEW.width / 2) / camera.z + camera.x, y: (y - VIEW.height / 2) / camera.z + camera.y, width: width / camera.z, height: height / camera.z }
}

const toScreen = ({ x, y }) => ({ x: (x - camera.x) * camera.z + VIEW.width / 2, y: (y - camera.y) * camera.z + VIEW.height / 2 })

function worldRect(element) {
  const inside = element.ownerDocument.defaultView.frameElement
  const rect = element.getBoundingClientRect()
  if (!inside) return fromScreen(rect)
  const outer = worldRect(inside)
  const scale = outer.width / inside.clientWidth
  return { x: outer.x + rect.x * scale, y: outer.y + rect.y * scale, width: rect.width * scale, height: rect.height * scale }
}

function pointOf({ find, at: [across, down] }) {
  const { x, y, width, height } = worldRect(document.querySelector(find))
  return { x: x + width * across, y: y + height * down }
}

function tween(move, t) {
  const p = move.over ? Math.min(1, Math.max(0, (t - move.t) / move.over)) : 1
  return { p, eased: move.isEven ? p : ease(p), isDone: p >= 1 }
}

function showCaption(words) {
  const line = $('caption').firstElementChild
  line.classList.add('is-away')
  setTimeout(() => {
    line.innerHTML = words
    line.classList.toggle('is-away', !words)
  }, 200)
}

const acts = {
  capture() {
    frames.overlay.classList.add('is-live')
    heard.overlay.onOpen({ mode: 'part', size: VIEW, pointer: cursor, barCenter: PILL, buttonCenter: null, showsLetters: true, lastArea: null, pageThumbs: [] })
  },
  chat() {
    for (const id of ['site', 'dock', 'cursor']) $(id).classList.add('is-away')
    $('crumbs').classList.remove('is-away')
    const question = frames.library.contentDocument.querySelector('textarea')
    question.spellcheck = false
    frames.library.focus()
    question.focus()
  },
  board: () => [...frames.library.contentDocument.querySelectorAll('button')].find((button) => button.textContent === 'Open board').click()
}

function begin(cue, inputs) {
  if (cue.caption !== undefined) showCaption(cue.caption)
  if (cue.camera) cameraMove = { t: cue.t, over: cue.over, isEven: cue.isEven, from: cue.over ? camera : { ...REST, ...cue.camera }, to: { ...REST, ...cue.camera } }
  if (cue.move) cursorMove = { t: cue.t, over: cue.over, from: cursor, to: pointOf(cue.move) }
  if (cue.act) acts[cue.act](cue.with)
  if (cue.press !== undefined) {
    isPressed = cue.press
    inputs.push({ kind: cue.press ? 'down' : 'up' })
  }
  if (cue.key) inputs.push({ kind: 'key', key: cue.key })
}

let next = 0

function seek(t) {
  const inputs = []
  while (next < cues.length && cues[next].t <= t + 1e-6) {
    const cue = cues[next++]
    begin(cue, inputs)
    if (cue.camera && !cue.over) camera = cameraMove.to
  }
  if (cameraMove) {
    const { eased, isDone } = tween(cameraMove, t)
    const { from, to } = cameraMove
    camera = Object.fromEntries(Object.keys(REST).map((axis) => [axis, mix(from[axis], to[axis], eased)]))
    if (isDone) cameraMove = null
  }
  if (cursorMove) {
    const { p, eased, isDone } = tween(cursorMove, t)
    const { from, to } = cursorMove
    const bow = Math.sin(Math.PI * p) * Math.min(26, Math.hypot(to.x - from.x, to.y - from.y) * 0.07)
    cursor = { x: mix(from.x, to.x, eased), y: mix(from.y, to.y, eased) + (isDone ? 0 : bow) }
    if (isDone) cursorMove = null
  }
  $('world').style.transform = `translate(${VIEW.width / 2}px, ${VIEW.height / 2}px)${camera.rx || camera.ry ? ` rotateX(${camera.rx}deg) rotateY(${camera.ry}deg)` : ''} scale(${camera.z}) translate(${-camera.x}px, ${-camera.y}px)`
  $('cursor').style.transform = `translate(${cursor.x}px, ${cursor.y}px) scale(${isPressed ? 0.88 : 1})`
  return { mouse: $('cursor').classList.contains('is-away') ? OFF_STAGE : toScreen(cursor), inputs }
}

function settled(check) {
  const { promise, resolve } = Promise.withResolvers()
  const look = () => (check() ? resolve() : setTimeout(look, 50))
  look()
  return promise
}

$('site').innerHTML = siteMarkup
frames.library.src = `${LIBRARY_PAGE}&theme=dark`
await settled(() => frames.library.contentDocument?.querySelector('[data-index]'))
await frames.library.contentWindow.crumbs.moveToBin(CARRY_BRAND_MARKS)
frames.overlay.src = '/capture.html#overlay'
frames.dock.src = '/capture.html#dock'
await settled(() => heard.overlay.onOpen && heard.dock.onView && frames.library.contentDocument?.querySelector('[data-index]'))
await document.fonts.ready
frames.library.contentWindow.location.hash = '#/chat'
await settled(() => frames.library.contentDocument.querySelector('textarea'))

window.film = { seek, length: cues.at(-1).t, opening: OPENING }
