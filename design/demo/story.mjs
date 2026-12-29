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
const click = () => add({ click: true })
const at = (find, across = 0.5, down = 0.5) => ({ find, at: [across, down] })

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
drift({ x: 640, y: 290, z: 1.14 }, 2.5)
wait(2.5)

caption('All named the same. Nothing to search.')
cut({ x: 905, y: 150, z: 2.7, rx: 10, ry: 14 })
drift({ x: 835, y: 190, z: 2.8, rx: 6, ry: 8 }, 1.8)
wait(1.8)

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

act('site')
caption('Or point at any part of any page.')
cut({ x: 630, y: 303, z: 1.08 })
wait(0.15)
act('capture')
wait(0.2)
move(at('post-words', 0.4), 0.45)
wait(0.35)
move(at('post-picture', 0.55, 0.45), 0.4)
wait(0.4)
move(at('follow-button'), 0.5)
wait(0.4)
move(at('follow-card', 0.45, 0.09), 0.35)
wait(0.45)
click()
wait(1.15)

act('details')
caption('Saved with its fonts, colours and code.')
cut({ x: 730, y: 250, z: 1.4 })
drift({ x: 776, y: 256, z: 1.62 }, 2.4)
wait(2.4)

act('search')
caption("Find any of them by what's in it.")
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
