export const maxFileBytes = 500 * 1024 * 1024
export const TOO_LARGE = 'This file is larger than 500 MB, so it was not saved.'

const mimeByExtension: Record<string, string> = {
  webm: 'video/webm', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg',
  weba: 'audio/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg',
  oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', mka: 'audio/x-matroska',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff', svg: 'image/svg+xml',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
  pdf: 'application/pdf', zip: 'application/zip', json: 'application/json', txt: 'text/plain', md: 'text/markdown',
  csv: 'text/csv', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript'
}

type Container = 'webm' | 'mkv' | 'mp4' | 'mov' | 'ogg' | 'wav' | 'mp3' | 'flac' | 'aac'

const extensionByContainer: Record<'video' | 'sound', Partial<Record<Container, string>>> = {
  video: { webm: 'webm', mkv: 'mkv', mp4: 'mp4', mov: 'mov', ogg: 'ogv' },
  sound: { webm: 'weba', mkv: 'mka', mp4: 'm4a', mov: 'm4a', ogg: 'ogg', wav: 'wav', mp3: 'mp3', flac: 'flac', aac: 'aac' }
}

const unknownMime = 'application/octet-stream'
const harmlessWhenOpened =
  /^(video\/[\w.+-]+|audio\/[\w.+-]+|font\/[\w.+-]+|image\/(png|jpeg|gif|webp|avif|bmp)|application\/pdf|text\/plain)$/

export interface FileType {
  ext: string
  mime: string
}

export function recordingType(kind: 'video' | 'sound', bytes: Uint8Array, claimedMime: string): FileType {
  const container = containerOf(bytes)
  const claimed = cleanMime(claimedMime)
  const claimedFamily = kind === 'video' ? 'video/' : 'audio/'
  const ext = container
    ? extensionByContainer[kind][container]
    : claimed.startsWith(claimedFamily) && Object.keys(mimeByExtension).find((name) => mimeByExtension[name] === claimed)
  if (!ext) throw new Error(`This kind of ${kind} can not be saved.`)
  return { ext, mime: mimeByExtension[ext] }
}

export function droppedFileType(name: string, claimedMime: string): FileType {
  const ext = /[^.]\.([a-z0-9]{1,10})$/i.exec(name)?.[1].toLowerCase() ?? 'bin'
  return { ext, mime: mimeByExtension[ext] ?? (cleanMime(claimedMime) || unknownMime) }
}

export function mimeSafeToServe(mime: string): string {
  return harmlessWhenOpened.test(mime) ? mime : unknownMime
}

export function isSvg(bytes: Uint8Array): boolean {
  const start = new TextDecoder().decode(bytes.subarray(0, 4096)).trimStart()
  return start.startsWith('<') && /<svg[\s>]/i.test(start) && !/<html[\s>]/i.test(start)
}

function cleanMime(claimed: string): string {
  const mime = claimed.split(';', 1)[0].trim().toLowerCase()
  return /^[a-z]+\/[a-z0-9][a-z0-9.+-]{0,100}$/.test(mime) ? mime : ''
}

function containerOf(bytes: Uint8Array): Container | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  if (bytes[0] === 0x1a && ascii(1, 4) === 'E\xdf\xa3') return ascii(0, 80).includes('matroska') ? 'mkv' : 'webm'
  if (ascii(4, 8) === 'ftyp') return ascii(8, 12) === 'qt  ' ? 'mov' : 'mp4'
  if (ascii(0, 4) === 'OggS') return 'ogg'
  if (ascii(0, 4) === 'fLaC') return 'flac'
  if (/^(RIFF|RF64)$/.test(ascii(0, 4)) && ascii(8, 12) === 'WAVE') return 'wav'
  if (ascii(0, 3) === 'ID3') return 'mp3'
  if (bytes[0] !== 0xff || (bytes[1] & 0xe0) !== 0xe0) return null
  return (bytes[1] & 0x06) === 0 ? 'aac' : 'mp3'
}
