import { BrowserWindow, nativeImage } from 'electron'
import type { Area } from '@shared/types'
import type { DecodedImage } from './engine/contract'
import { isSvg } from './engine/filetypes'
import { sniffPicture } from './engine/media'
import { declaredSize } from './image-header'

const THUMB_WIDTH = 640
const SMALL_EDGE = 1200
const SAMPLE_EDGE = 96
const OPAQUE_FROM = 250
const MOST_CLEAR = 0.4
const MAX_PIXELS = 100_000_000
const MAX_SVG_HEIGHT = 2000
const DECODE_LIMIT_MS = 20_000
const DECODER_REST_MS = 20_000
const SVG_LIMIT_MS = 5_000
const TILE = 2048
const JPEG_EDGE = 4
const JPEG_BLACK = 48
const PNG_BLACK = 2

interface ChromiumDecode {
  width: number
  height: number
  thumb: string
  sample: string
}

let decoder: Promise<BrowserWindow> | null = null
let resting: NodeJS.Timeout | undefined
let previousDecode: Promise<unknown> = Promise.resolve()

function decoderWindow(): Promise<BrowserWindow> {
  decoder ??= (async () => {
    const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('render-process-gone', () => window.destroy())
    window.on('closed', () => (decoder = null))
    await window.loadURL('data:text/html,<title>decoder</title>')
    return window
  })()
  return decoder
}

function runInDecoder<T>(bytes: Uint8Array, body: string): Promise<T> {
  const decoding = previousDecode.then(() => decodeAlone<T>(bytes, body))
  previousDecode = decoding.catch(() => undefined)
  return decoding
}

async function decodeAlone<T>(bytes: Uint8Array, body: string): Promise<T> {
  clearTimeout(resting)
  const window = await decoderWindow()
  const base64 = JSON.stringify(Buffer.from(bytes).toString('base64'))
  const drawing: Promise<T> = window.webContents.executeJavaScript(`(async () => {
    const raw = Uint8Array.from(atob(${base64}), (c) => c.charCodeAt(0))
    const readSvg = async () => {
      const image = new Image()
      image.src = URL.createObjectURL(new Blob([raw], { type: 'image/svg+xml' }))
      try {
        await image.decode()
        const ratio = image.naturalHeight / image.naturalWidth || 1
        const width = Math.max(1, Math.round(Math.min(${THUMB_WIDTH}, ${MAX_SVG_HEIGHT} / ratio)))
        const canvas = new OffscreenCanvas(width, Math.max(1, Math.round(width * ratio)))
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
        return canvas
      } finally {
        URL.revokeObjectURL(image.src)
      }
    }
    const picture = ${isSvg(bytes)} ? await readSvg() : await createImageBitmap(new Blob([raw]))
    const draw = (width, height, background) => {
      const canvas = new OffscreenCanvas(width, height)
      const pen = canvas.getContext('2d')
      pen.imageSmoothingQuality = 'high'
      if (background) {
        pen.fillStyle = background
        pen.fillRect(0, 0, width, height)
      }
      pen.drawImage(picture, 0, 0, width, height)
      return canvas
    }
    const encode = async (canvas, type, quality) => {
      const reader = new FileReader()
      const done = new Promise((resolve) => (reader.onload = () => resolve(reader.result.split(',')[1])))
      reader.readAsDataURL(await canvas.convertToBlob({ type, quality }))
      return done
    }
    ${body}
  })()`)
  const { promise: tooSlow, reject } = Promise.withResolvers<never>()
  const limit = setTimeout(() => {
    reject(new Error('This picture took too long to open.'))
    window.destroy()
  }, isSvg(bytes) ? SVG_LIMIT_MS : DECODE_LIMIT_MS)
  const stopped = () => reject(new Error('The picture reader stopped.'))
  window.once('closed', stopped)
  return Promise.race([drawing, tooSlow]).finally(() => {
    clearTimeout(limit)
    clearTimeout(resting)
    resting = setTimeout(closeDecoder, DECODER_REST_MS)
    if (!window.isDestroyed()) window.off('closed', stopped)
  })
}

export async function decodeImage(bytes: Uint8Array): Promise<DecodedImage> {
  const declared = declaredSize(bytes)
  if (declared && declared.width * declared.height > MAX_PIXELS) throw new Error('This picture is too large.')
  let decoded: ChromiumDecode
  try {
    decoded = await runInDecoder<ChromiumDecode>(bytes, `
      const { width, height } = picture
      const thumbWidth = Math.min(${THUMB_WIDTH}, width)
      const thumbHeight = Math.max(1, Math.round(height * thumbWidth / width))
      const seeThrough = draw(thumbWidth, thumbHeight)
      const drawn = seeThrough.getContext('2d').getImageData(0, 0, thumbWidth, thumbHeight).data
      let clear = 0
      for (let i = 3; i < drawn.length; i += 4) if (drawn[i] < ${OPAQUE_FROM}) clear++
      const onlyEdgesAreClear = clear > 0 && clear <= thumbWidth * thumbHeight * ${MOST_CLEAR}
      const thumb = onlyEdgesAreClear
        ? await encode(seeThrough, 'image/webp', 0.88)
        : await encode(draw(thumbWidth, thumbHeight, '#ffffff'), 'image/jpeg', 0.88)
      const sampleWidth = Math.min(${SAMPLE_EDGE}, width), sampleHeight = Math.min(${SAMPLE_EDGE}, height)
      const pixels = draw(sampleWidth, sampleHeight).getContext('2d').getImageData(0, 0, sampleWidth, sampleHeight).data
      let sample = ''
      for (let i = 0; i < pixels.length; i += 8192) sample += String.fromCharCode(...pixels.subarray(i, i + 8192))
      return { width, height, thumb, sample: btoa(sample) }`)
  } catch {
    throw new Error('This picture could not be opened.')
  }
  return {
    width: decoded.width,
    height: decoded.height,
    thumb: new Uint8Array(Buffer.from(decoded.thumb, 'base64')),
    sampleRgba: new Uint8Array(Buffer.from(decoded.sample, 'base64'))
  }
}

export function isBlackIn(bytes: Uint8Array, areas: readonly Area[], except: readonly Area[]): Promise<boolean> {
  const isJpeg = sniffPicture(bytes) === 'jpg'
  return runInDecoder<boolean>(bytes, `
    const inset = (side) => ${isJpeg} ? Math.min(${JPEG_EDGE}, Math.floor((side - 1) / 2)) : 0
    for (const area of ${JSON.stringify(areas)}) {
      const [across, down] = [inset(area.width), inset(area.height)]
      const [right, bottom] = [area.x + area.width - across, area.y + area.height - down]
      for (let y = area.y + down; y < bottom; y += ${TILE}) for (let x = area.x + across; x < right; x += ${TILE}) {
        const [width, height] = [Math.min(${TILE}, right - x), Math.min(${TILE}, bottom - y)]
        const pen = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
        pen.drawImage(picture, x, y, width, height, 0, 0, width, height)
        for (const other of ${JSON.stringify(except)}) pen.fillRect(other.x - x, other.y - y, other.width, other.height)
        const pixels = pen.getImageData(0, 0, width, height).data
        for (let i = 0; i < pixels.length; i += 4) {
          if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > ${isJpeg ? JPEG_BLACK : PNG_BLACK} || pixels[i + 3] < 255) return false
        }
      }
    }
    return true`)
}

export function smallJpeg(bytes: Buffer): Uint8Array | null {
  const picture = nativeImage.createFromBuffer(bytes)
  if (picture.isEmpty()) return null
  const { width, height } = picture.getSize()
  const scale = Math.min(1, SMALL_EDGE / Math.max(width, height))
  const small = scale < 1 ? picture.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'best' }) : picture
  return small.toJPEG(85)
}

export async function toPng(bytes: Uint8Array): Promise<Uint8Array> {
  const picture = nativeImage.createFromBuffer(Buffer.from(bytes))
  if (!picture.isEmpty()) return picture.toPNG()
  const png = await runInDecoder<string>(bytes, `return encode(draw(picture.width, picture.height), 'image/png')`)
  return new Uint8Array(Buffer.from(png, 'base64'))
}

export function closeDecoder(): void {
  clearTimeout(resting)
  void decoder?.then((window) => window.destroy())
}
