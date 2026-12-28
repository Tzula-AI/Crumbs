/// <reference types="electron-vite/node" />
import { Worker } from 'node:worker_threads'
import type { PartKind, Rect } from '@shared/capture'
import { boxesAt, sharedShare, type DetectedBox } from './detect'
import createDetector from './detect-worker?nodeWorker'
import type { Part, PartSource, Point } from './parts'
import { drawnFor, findMovement } from './movement'
import type { ScreenPicture } from './picture'
import { findVideos } from './video-frames'

const IDLE_BEFORE_REST_MS = 60_000
const names: Partial<Record<PartKind, string>> = { card: 'Card', picture: 'Picture', video: 'Video', button: 'Button', text: 'Text', section: 'Section' }

export class DetectedParts implements PartSource {
  private worker: Worker | null = null
  private resting: NodeJS.Timeout | undefined
  private request = 0
  private boxes: DetectedBox[] = []
  private picture: ScreenPicture | null = null

  constructor(private readonly openingPicture: () => Promise<ScreenPicture>) {}

  async begin(): Promise<void> {
    clearTimeout(this.resting)
    this.boxes = []
    this.picture = await this.openingPicture()
    this.boxes = await this.detect(this.picture)
  }

  async partsAt(point: Point): Promise<Part[] | null> {
    if (!this.picture) return null
    const { bounds, scale } = this.picture
    const found = boxesAt(this.boxes, (point.x - bounds.x) * scale, (point.y - bounds.y) * scale)
    return found.map((box) => ({
      id: `detected:${box.kind}:${box.x},${box.y},${box.width},${box.height}`,
      name: names[box.kind] ?? 'Part',
      kind: box.kind,
      bounds: { x: bounds.x + box.x / scale, y: bounds.y + box.y / scale, width: box.width / scale, height: box.height / scale }
    }))
  }

  compareWith(soon: ScreenPicture, later: ScreenPicture, outlines: readonly Rect[]): void {
    if (!this.picture) return
    const { scale } = this.picture
    const drawn = outlines.flatMap(drawnFor).map(({ x, y, width, height }) => ({ x: x * scale, y: y * scale, width: width * scale, height: height * scale }))
    const videos = findVideos(this.picture, this.boxes, findMovement([this.picture, soon, later], drawn))
    const others = this.boxes.filter((box) => !videos.some((video) => sharedShare(video, box) > 0.92))
    this.boxes = [...others, ...videos.map((video) => ({ ...video, kind: 'video' as const }))]
  }

  async saveInputFor(): Promise<null> {
    return null
  }

  end(): void {
    this.boxes = []
    this.picture = null
    clearTimeout(this.resting)
    this.resting = setTimeout(() => this.close(), IDLE_BEFORE_REST_MS)
    this.resting.unref()
  }

  close(): void {
    clearTimeout(this.resting)
    void this.worker?.terminate()
    this.worker = null
  }

  private detect({ bgra, width, height }: ScreenPicture): Promise<DetectedBox[]> {
    this.worker ??= createDetector({})
    const worker = this.worker
    worker.unref()
    const request = ++this.request
    const pixels = new Uint8Array(bgra).buffer
    return new Promise((done, fail) => {
      const stop = () => {
        worker.off('message', onMessage)
        worker.off('error', onError)
      }
      const onMessage = (answer: { request: number; boxes: DetectedBox[] }) => {
        if (answer.request !== request) return
        stop()
        done(answer.boxes)
      }
      const onError = (error: Error) => {
        stop()
        if (this.worker === worker) this.worker = null
        fail(error)
      }
      worker.on('message', onMessage)
      worker.on('error', onError)
      worker.postMessage({ request, pixels, width, height }, [pixels])
    })
  }
}
