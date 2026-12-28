import { agentScene } from './agent.mjs'

export const cues = []
let now = 0

const add = (cue) => cues.push({ t: now, ...cue })
const wait = (seconds) => { now += seconds }
const caption = (words) => add({ caption: words })
const camera = (to, over = 0.7) => add({ camera: to, over })
const act = (name, on) => add({ act: name, with: on })
const key = (name) => add({ key: name })

function move(target, over = 0.55) {
  add({ move: target, over })
  wait(over)
}

function press() {
  add({ press: true })
  wait(0.1)
}

function release() {
  add({ press: false })
  wait(0.1)
}

function click(target, over) {
  if (target) move(target, over)
  press()
  release()
}

function type(words, every = 0.055) {
  for (const letter of words) {
    key(letter)
    wait(every)
  }
}

const site = (find, at) => ({ find, at })
const app = (find, more) => ({ within: 'library', find, ...more })

const CLOSE_ON_PICTURE = { x: 632, y: 351, z: 1.25 }
const CLOSE_ON_SEARCH = { x: 700, y: 226, z: 1.456 }

caption('See something you like?')
wait(0.85)
caption('Press <kbd>⇧</kbd><kbd>⌘</kbd><kbd>1</kbd> and point at it.')
wait(0.25)
act('capture')
camera(CLOSE_ON_PICTURE, 0.8)
move(site('#picture', [0.6, 0.52]), 1)
wait(0.5)
caption('One click saves that part.')
click()
wait(1.2)
key('Enter')
wait(0.5)

caption('It lands in your library.')
act('show', 'crumbs')
act('hide', 'dock')
camera({}, 0.7)
move(app('[data-id^="n"]', { at: [0.7, 0.6] }), 0.8)
wait(0.5)

caption('Find it again in plain words.')
click(app('input[type="search"]', { at: [0.3, 0.5] }), 0.5)
camera(CLOSE_ON_SEARCH, 0.7)
wait(0.25)
type('warm office')
wait(1.1)

caption('Or by colour.')
click(app('[aria-label="Clear search"]'), 0.45)
click(app('[aria-label="Search by colour"]'), 0.35)
wait(0.3)
click(app('[aria-label="#8a9a7b"]'), 0.45)
move(app('[data-index="3"]', { at: [0.8, 1.2] }), 0.5)
wait(0.4)

caption('Drag across a few to select them.')
camera({}, 0.7)
move(app('[data-index="3"]', { at: [1.04, 0.62] }), 0.7)
press()
move(app('[data-index="0"]', { at: [0.5, 0.3] }), 0.9)
release()
wait(0.5)

caption('Put them on a board.')
click(app('[role="toolbar"] [aria-label="Add to board"]'), 0.5)
wait(0.3)
click(app('[role="menuitem"]', { text: 'Office refresh' }), 0.4)
wait(0.35)
click(app('button', { text: 'Open board' }), 0.5)
wait(0.6)

caption('Arrange it your way.')
move(app('[data-piece^="n"]'), 0.6)
press()
move(app('[data-piece="vases"]', { at: [0.5, 1.65] }), 0.9)
release()
wait(0.5)

agentScene({ wait, caption, camera, act, move, click, app })

caption('')
act('hide', 'agent')
act('hide', 'crumbs')
act('library')
camera({}, 0.5)
move({ x: 980, y: 520 }, 0.5)
wait(0.1)
add({})
