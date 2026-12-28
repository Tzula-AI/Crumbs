export const cues = []
export const OPENING = 1.8
let now = 0

const add = (cue) => cues.push({ t: now, ...cue })
const wait = (seconds) => { now += seconds }
const caption = (words) => add({ caption: words })
const cut = (to) => add({ camera: to, over: 0 })
const drift = (to, over) => add({ camera: to, over, isEven: true })
const glide = (to, over) => add({ camera: to, over })
const act = (name, on) => add({ act: name, with: on })
const key = (name) => add({ key: name })

function move(target, over) {
  add({ move: target, over })
  wait(over)
}

function click() {
  add({ press: true })
  wait(0.1)
  add({ press: false })
  wait(0.1)
}

function type(words) {
  for (const letter of words) {
    key(letter)
    wait(letter === ' ' ? 0.075 : 0.045)
  }
}

caption('Save what inspires you.')
cut({ x: 632, y: 345, z: 1.14 })
drift({ x: 646, y: 342, z: 1.3 }, 3.6)
wait(0.3)
act('capture')
move({ find: '#picture', at: [0.6, 0.52] }, 0.9)
wait(0.55)
click()
wait(1.35)
key('Enter')
wait(0.4)

act('chat')
caption('Describe a mood.')
cut({ x: 556, y: 512, z: 2.25, rx: 10, ry: -12 })
drift({ x: 580, y: 518, z: 2.4, rx: 5, ry: -6 }, 4)
wait(0.35)
type('Create a moodboard for a slow Sunday morning')
wait(0.4)
key('Enter')
wait(0.3)

caption('Get a direction, and ideas to take it further.')
cut({ x: 696, y: 222, z: 1.42 })
drift({ x: 696, y: 240, z: 1.45 }, 3.9)
wait(3.9)
glide({ x: 690, y: 330, z: 1.3 }, 0.9)
wait(1.7)

act('board')
caption('All from things you saved.')
cut({ x: 700, y: 312, z: 1.3 })
drift({ x: 702, y: 326, z: 1.5 }, 5.4)
wait(3.1)
caption('A moodboard from one sentence.')
wait(0.5 + OPENING)
add({})
