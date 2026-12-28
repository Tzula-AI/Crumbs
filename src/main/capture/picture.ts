import { nativeImage, type NativeImage } from 'electron'
import type { Rect } from '@shared/capture'
import { moved, toPixels } from '../geometry'

const READABLE_BY_AI_BYTES = 3.6 * 1024 * 1024
const THUMB_WIDTH = 480

export interface ScreenPicture {
  bounds: Rect
  scale: number
  width: number
  height: number
  bgra: Buffer
}

export function crop(picture: ScreenPicture, area: Rect): NativeImage {
  const cut = toPixels(moved(area, -picture.bounds.x, -picture.bounds.y), picture.scale, picture)
  const isWhole = cut.width === picture.width && cut.height === picture.height
  return nativeImage.createFromBitmap(isWhole ? picture.bgra : cutOut(picture, cut), { width: cut.width, height: cut.height })
}

export function cutOut({ bgra, width }: Pick<ScreenPicture, 'bgra' | 'width'>, cut: Rect): Buffer {
  const result = Buffer.allocUnsafeSlow(cut.width * cut.height * 4)
  for (let row = 0; row < cut.height; row++) {
    const from = ((cut.y + row) * width + cut.x) * 4
    bgra.copy(result, row * cut.width * 4, from, from + cut.width * 4)
  }
  return result
}

export function encode(picture: NativeImage, isWholeScreen: boolean): Uint8Array {
  const candidates = [...(isWholeScreen ? [] : [() => picture.toPNG()]), () => picture.toJPEG(92), () => picture.toJPEG(80)]
  for (const candidate of candidates) {
    const bytes = candidate()
    if (bytes.length < READABLE_BY_AI_BYTES) return bytes
  }
  return picture.toJPEG(70)
}

export function thumbOf(picture: NativeImage): string {
  const { width } = picture.getSize()
  const small = width > THUMB_WIDTH ? picture.resize({ width: THUMB_WIDTH }) : picture
  return `data:image/jpeg;base64,${small.toJPEG(85).toString('base64')}`
}

export function unavailable<T>(): Promise<T> {
  const nothing = Promise.reject<T>(new Error('The screen was not captured.'))
  nothing.catch(() => {})
  return nothing
}
