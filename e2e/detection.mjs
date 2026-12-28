import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { startLevel } from '../src/renderer/src/capture/levels.ts'
import { boxesAt, detectBoxes, sharedShare } from '../src/main/capture/detect.ts'

const SIZE = { width: 1440, height: 900 }
const GOOD_MATCH = 0.75
const POINTS = [[0.5, 0.5], [0.2, 0.3], [0.8, 0.7], [0.08, 0.5], [0.5, 0.12]]
const pages = process.argv.slice(2)
if (!pages.length) throw new Error('Give the addresses of the pages to check.')

const readParts = () => {
  const found = []
  const isClear = (color) => color === 'transparent' || /rgba\(.*, 0\)$/.test(color)
  const add = (kind, element, { x, y, width, height, right, bottom }) => {
    const style = getComputedStyle(element)
    const top = document.elementFromPoint(x + width / 2, y + height / 2)
    const isSeen = style.visibility === 'visible' && Number(style.opacity) >= 0.5 && top && (element.contains(top) || top.contains(element))
    const fits = width >= 12 && height >= 10 && x >= 0 && y >= 0 && right <= innerWidth && bottom <= innerHeight && width * height <= innerWidth * innerHeight * 0.85
    if (isSeen && fits) found.push({ kind, x, y, width, height })
  }
  for (const element of document.querySelectorAll('*')) {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    if (element.matches('img, video, picture, canvas') && box.width >= 40 && box.height >= 40) add('picture', element, box)
    let around = element.parentElement
    while (around && isClear(getComputedStyle(around).backgroundColor)) around = around.parentElement
    const behind = around ? getComputedStyle(around).backgroundColor : 'rgb(255, 255, 255)'
    const isFilled = !isClear(style.backgroundColor) && style.backgroundColor !== behind
    const isOutlined = ['Top', 'Right', 'Bottom', 'Left'].every((side) => {
      const color = style[`border${side}Color`]
      return parseFloat(style[`border${side}Width`]) > 0 && !isClear(color) && color !== behind
    })
    const isButton = element.matches('button, input, [role=button], a') || (box.height < 60 && box.width < 400)
    if ((isFilled || isOutlined) && style.display !== 'inline') add(isButton ? 'button' : 'card', element, box)
    if (element.matches('h1, h2, h3, p') && element.textContent.trim()) {
      const words = document.createRange()
      words.selectNodeContents(element)
      add('text', element, words.getBoundingClientRect())
    }
  }
  return found
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined })
const total = {}
const firstPick = [0, 0]
for (const address of pages) {
  const page = await browser.newPage({ viewport: SIZE })
  await page.goto(address, { waitUntil: 'load', timeout: 30_000 }).catch(() => {})
  await page.waitForTimeout(3000)
  const picture = await page.screenshot()
  const parts = await page.evaluate(readParts)
  await page.close()
  const bgra = execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-'], { input: picture, maxBuffer: 1e9 })
  const pixels = new Uint32Array(new Uint8Array(bgra).buffer)
  detectBoxes(pixels, SIZE.width, SIZE.height)
  const started = performance.now()
  const boxes = detectBoxes(pixels, SIZE.width, SIZE.height)
  const took = Math.round(performance.now() - started)
  const tally = {}
  for (const part of parts) {
    const isFound = POINTS.some(([across, down]) =>
      boxesAt(boxes, part.x + part.width * across, part.y + part.height * down).some((box) => sharedShare(box, part) >= GOOD_MATCH))
    if (part.kind === 'button') {
      const levels = boxesAt(boxes, part.x + part.width / 2, part.y + part.height / 2)
      firstPick[1]++
      if (levels.length && sharedShare(levels[startLevel(levels)], part) >= GOOD_MATCH) firstPick[0]++
    }
    for (const counts of [(tally[part.kind] ??= [0, 0]), (total[part.kind] ??= [0, 0])]) {
      counts[1]++
      if (isFound) counts[0]++
    }
  }
  console.log(address, `${took} ms`, Object.entries(tally).map(([kind, [found, all]]) => `${kind} ${found}/${all}`).join(', '))
}
const [found, all] = Object.values(total).reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0])
console.log('Total', Object.entries(total).map(([kind, [hits, count]]) => `${kind} ${hits}/${count}`).join(', '), `overall ${found}/${all}`)
console.log(`A click in the middle of a button takes the button: ${firstPick[0]}/${firstPick[1]}`)
await browser.close()
