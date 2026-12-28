import { desktopMarkup, marqueeOver, pickUp } from './desktop.mjs'
import { CARRY_BRAND_MARKS, LIBRARY_PAGE } from './staging.mjs'
import { cues } from './story.mjs'

const VIEW = { width: 1200, height: 607 }
const REST = { x: VIEW.width / 2, y: VIEW.height / 2, z: 1, rx: 0, ry: 0 }

const $ = (id) => document.getElementById(id)
const [library, button] = [$('library'), $('button')]
const ease = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2)
const mix = (from, to, p) => from + (to - from) * p

let camera = { ...REST }
let cameraMove = null
let cursor = { x: 300, y: 640 }
let cursorMove = null
let pressedAt = null

window.filmCrumbs = () => {
  const silent = new Proxy({}, { get: () => () => {} })
  return { platform: 'darwin', saveFiles: async () => [], capture: new Proxy({ button: silent }, { get: (own, key) => own[key] ?? (() => {}) }) }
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
  library() {
    for (const id of ['desktop', 'button', 'cursor']) $(id).classList.add('is-away')
    $('crumbs').classList.remove('is-away')
  },
  search() {
    write('input[type="search"]')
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

function begin(cue, keys) {
  if (cue.caption) showCaption(cue.caption)
  if (cue.camera) {
    const to = { ...REST, ...cue.camera }
    if (!cue.over) camera = to
    cameraMove = cue.over ? { ...cue, from: camera, to } : null
  }
  if (cue.move) cursorMove = { ...cue, from: cursor, to: cue.move }
  if (cue.act) acts[cue.act]()
  if (cue.key) keys.push(cue.key)
}

function progress({ t: start, over, isEven }, t) {
  const p = Math.min(1, Math.max(0, (t - start) / over))
  return isEven ? p : ease(p)
}

let next = 0

function seek(t) {
  const keys = []
  while (next < cues.length && cues[next].t <= t + 1e-6) begin(cues[next++], keys)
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
  return keys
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
button.src = '/capture.html#button'
await settled(() => button.contentDocument?.querySelector('.orb') && library.contentDocument?.querySelector('[data-index]'))
await document.fonts.ready

window.film = { seek, length: cues.at(-1).t }
