import type { AskPage } from './files'
import type { StitchPlan } from './page/scroll'

const MS_BETWEEN_SHOTS = 520
const MOST_PIXELS = 40_000_000
const LARGEST_BYTES = 3.6 * 1024 * 1024
const QUALITIES = [0.92, 0.85, 0.7, 0.5]
let lastShotAt = 0

async function shoot(tabId: number, windowId: number): Promise<ImageBitmap> {
  const wait = lastShotAt + MS_BETWEEN_SHOTS - Date.now()
  if (wait > 0) await new Promise((done) => setTimeout(done, wait))
  if (!(await chrome.tabs.get(tabId)).active) throw new Error('Keep the page in front while it is being saved.')
  lastShotAt = Date.now()
  const address = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' })
  return createImageBitmap(await (await fetch(address)).blob())
}

export async function stitch(tabId: number, id: string, askPage: AskPage): Promise<Blob> {
  const { windowId } = await chrome.tabs.get(tabId)
  try {
    const { view, height, windowWidth } = await askPage<StitchPlan>('stitch-begin', { id })
    let canvas: OffscreenCanvas | null = null
    let pen: OffscreenCanvasRenderingContext2D | null = null
    let size = 1
    let done = 0
    while (done < height) {
      const { top } = await askPage<{ top: number }>('stitch-step', { top: done })
      const shot = await shoot(tabId, windowId)
      const scale = shot.width / windowWidth
      if (!canvas) {
        size = Math.min(scale, scale * Math.sqrt(MOST_PIXELS / (view.width * height * scale * scale)))
        canvas = new OffscreenCanvas(Math.round(view.width * size), Math.round(height * size))
        pen = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!
      }
      pen!.drawImage(shot, view.x * scale, view.y * scale, view.width * scale, view.height * scale, 0, Math.round(top * size), Math.round(view.width * size), Math.round(view.height * size))
      shot.close()
      if (top + view.height <= done) break
      done = top + view.height
    }
    if (!canvas) throw new Error('This page is empty.')
    let picture = await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITIES[0] })
    for (const quality of QUALITIES.slice(1)) {
      if (picture.size <= LARGEST_BYTES) break
      picture = await canvas.convertToBlob({ type: 'image/jpeg', quality })
    }
    return picture
  } finally {
    await askPage('stitch-end').catch(() => {})
  }
}
