import { parentPort } from 'node:worker_threads'
import { detectBoxes } from './detect'

parentPort!.on('message', ({ request, pixels, width, height }: { request: number; pixels: ArrayBuffer; width: number; height: number }) => {
  parentPort!.postMessage({ request, boxes: detectBoxes(new Uint32Array(pixels), width, height) })
})
