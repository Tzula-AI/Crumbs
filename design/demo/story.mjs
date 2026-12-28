export const cues = []
let now = 0

const add = (cue) => cues.push({ t: now, ...cue })
const wait = (seconds) => { now += seconds }
const caption = (words) => add({ caption: words })
const cut = (to) => add({ camera: to, over: 0 })
const drift = (to, over) => add({ camera: to, over, isEven: true })
const glide = (to, over) => add({ camera: to, over })
const act = (name) => add({ act: name })
const key = (name) => add({ key: name })

function move(to, over) {
  add({ move: to, over })
  wait(over)
}

function type(words) {
  for (const letter of words) {
    key(letter)
    wait(letter === ' ' ? 0.075 : 0.045)
  }
}

caption('Screenshots pile up on your desktop.')
act('pile')
cut({ x: 612, y: 296, z: 1.06 })
drift({ x: 640, y: 290, z: 1.14 }, 2.6)
wait(2.6)

caption('All named the same. Nothing to search.')
cut({ x: 905, y: 150, z: 2.7, rx: 10, ry: 14 })
drift({ x: 835, y: 190, z: 2.8, rx: 6, ry: 8 }, 2.2)
wait(2.2)

caption('Drop them in Crumbs.')
cut({ x: 600, y: 303, z: 1 })
move({ x: 96, y: 580 }, 0.35)
act('press')
move({ x: 1180, y: 40 }, 0.8)
wait(0.15)
act('pickUp')
move({ x: 640, y: 470 }, 0.55)
move({ x: 600, y: 545 }, 0.4)
act('hoverButton')
wait(0.3)
act('drop')
wait(0.55)

act('library')
caption('It reads every one of them.')
cut({ x: 600, y: 290, z: 1.12 })
drift({ x: 640, y: 300, z: 1.24 }, 1.9)
wait(1.9)

act('search')
caption('Find any of them by what is in it.')
cut({ x: 660, y: 170, z: 1.7 })
drift({ x: 650, y: 186, z: 1.62 }, 3.4)
wait(0.3)
type('poster with a red circle')
wait(1.7)

act('chat')
caption('Group them with one sentence.')
cut({ x: 556, y: 512, z: 2.25, rx: 10, ry: -12 })
drift({ x: 566, y: 516, z: 2.35, rx: 5, ry: -6 }, 2.4)
wait(0.25)
type('Group all my posters')
wait(0.3)
key('Enter')
wait(0.25)
cut({ x: 696, y: 222, z: 1.42 })
glide({ x: 696, y: 250, z: 1.42 }, 2.6)
wait(2.7)

act('board')
caption('Every screenshot, where you can find it.')
cut({ x: 700, y: 306, z: 1.28 })
drift({ x: 702, y: 312, z: 1.46 }, 3.8)
wait(3.8)
add({})
