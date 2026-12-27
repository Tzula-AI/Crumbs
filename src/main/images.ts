import { BrowserWindow, nativeImage } from 'electron'
import type { DecodedImage } from './engine/contract'

const THUMB_WIDTH = 640
const SAMPLE_EDGE = 96

function bgraToRgba(pixels: Buffer): Uint8Array {
  const out = new Uint8Array(pixels.length)
  for (let i = 0; i < pixels.length; i += 4) {
    out[i] = pixels[i + 2]
    out[i + 1] = pixels[i + 1]
    out[i + 2] = pixels[i]
    out[i + 3] = pixels[i + 3]
  }
  return out
}

let decoder: Promise<BrowserWindow> | null = null

async function decodeWithChromium(bytes: Uint8Array): Promise<string> {
  decoder ??= (async () => {
    const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
    window.on('closed', () => (decoder = null))
    await window.loadURL('data:text/html,<title>decoder</title>')
    return window
  })()
  const { webContents } = await decoder
  const base64 = Buffer.from(bytes).toString('base64')
  return webContents.executeJavaScript(`(async () => {
    const raw = Uint8Array.from(atob(${JSON.stringify(base64)}), (c) => c.charCodeAt(0))
    const picture = await createImageBitmap(new Blob([raw]))
    const canvas = new OffscreenCanvas(picture.width, picture.height)
    canvas.getContext('2d').drawImage(picture, 0, 0)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    return new Promise((done) => {
      const reader = new FileReader()
      reader.onload = () => done(reader.result)
      reader.readAsDataURL(blob)
    })
  })()`)
}

export async function decodeImage(bytes: Uint8Array): Promise<DecodedImage> {
  let picture = nativeImage.createFromBuffer(Buffer.from(bytes))
  if (picture.isEmpty()) picture = nativeImage.createFromDataURL(await decodeWithChromium(bytes))
  if (picture.isEmpty()) throw new Error('This picture could not be opened.')
  const { width, height } = picture.getSize()
  const thumb = width > THUMB_WIDTH ? picture.resize({ width: THUMB_WIDTH, quality: 'best' }) : picture
  const sample = picture.resize({ width: Math.min(SAMPLE_EDGE, width), height: Math.min(SAMPLE_EDGE, height), quality: 'good' })
  return { width, height, thumbJpeg: thumb.toJPEG(86), sampleRgba: bgraToRgba(sample.toBitmap()) }
}

export function closeDecoder(): void {
  void decoder?.then((window) => window.destroy())
}
