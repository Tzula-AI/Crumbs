import { CHUNK_BYTES, LARGEST_FILE_BYTES, TOO_LARGE, type Line, type SentFile } from '@shared/bridge'

export type AskPage = <T>(name: string, value?: unknown) => Promise<T>

const PIECE_DEADLINE_MS = 30_000
const WANTED = { picture: /^image\//, video: /^video\//, sound: /^(audio|video)\// }
const STREAM_LISTS = /mpegurl|dash\+xml/i
const MIME_BY_ENDING: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', weba: 'audio/webm', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif'
}

export type FileKind = keyof typeof WANTED

export function base64(bytes: Uint8Array): string {
  let letters = ''
  for (let at = 0; at < bytes.length; at += 8192) letters += String.fromCharCode(...bytes.subarray(at, at + 8192))
  return btoa(letters)
}

function nameOf(address: string): string {
  if (!/^https?:/.test(address)) return ''
  const last = new URL(address).pathname.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

export async function upload(line: Line, mime: string, name: string, send: (add: (data: string, at?: number) => Promise<void>) => Promise<void>): Promise<SentFile> {
  const file = await line.ask<string>('file-start')
  try {
    await send((data, at) => line.ask('file-add', { file, data, at }, PIECE_DEADLINE_MS))
    return { file, mime, name }
  } catch (error) {
    line.tell('file-drop', { file })
    throw error
  }
}

export const sendBlob = (line: Line, blob: Blob, name: string): Promise<SentFile> =>
  upload(line, blob.type, name, async (add) => {
    for (let at = 0; at < blob.size; at += CHUNK_BYTES) await add(base64(new Uint8Array(await blob.slice(at, at + CHUNK_BYTES).arrayBuffer())))
  })

export async function openFile(address: string, kind: FileKind, signal?: AbortSignal): Promise<{ response: Response; mime: string; name: string } | null> {
  if (!/^(https?|data):/.test(address)) return null
  const response = await fetch(address, { credentials: 'include', signal }).catch(() => null)
  if (!response?.ok || !response.body) return null
  const name = nameOf(address)
  const said = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  const mime = WANTED[kind].test(said) ? said : /^(|application\/octet-stream|binary\/octet-stream)$/.test(said) ? MIME_BY_ENDING[name.split('.').at(-1)?.toLowerCase() ?? ''] ?? '' : ''
  if (!WANTED[kind].test(mime) || STREAM_LISTS.test(said)) {
    await response.body.cancel()
    return null
  }
  return { response, mime, name: name || `${kind}.${Object.entries(MIME_BY_ENDING).find(([, value]) => value === mime)?.[0] ?? 'bin'}` }
}

export async function sendAddress(line: Line, address: string, kind: FileKind, askPage: AskPage): Promise<SentFile | null> {
  if (address.startsWith('blob:')) return sendPageBlob(line, address, kind, askPage)
  const opened = await openFile(address, kind)
  if (!opened) return null
  const { response, mime, name } = opened
  if (Number(response.headers.get('content-length') ?? 0) > LARGEST_FILE_BYTES) {
    await response.body?.cancel()
    throw new Error(TOO_LARGE)
  }
  const body = response.body!
  return upload(line, mime, name, async (add) => {
    let held: Uint8Array[] = []
    let size = 0
    const flush = async () => {
      const whole = new Uint8Array(size)
      let at = 0
      for (const part of held) {
        whole.set(part, at)
        at += part.length
      }
      held = []
      size = 0
      for (let from = 0; from < whole.length; from += CHUNK_BYTES) await add(base64(whole.subarray(from, from + CHUNK_BYTES)))
    }
    const reader = body.getReader()
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      const part = next.value
      held.push(part)
      size += part.length
      if (size >= CHUNK_BYTES) await flush()
    }
    if (size) await flush()
  })
}

async function sendPageBlob(line: Line, address: string, kind: FileKind, askPage: AskPage): Promise<SentFile | null> {
  const found = await askPage<{ size: number; mime: string } | null>('blob-open', { address })
  if (!found) return null
  try {
    if (!WANTED[kind].test(found.mime) || found.size > LARGEST_FILE_BYTES) return null
    return await upload(line, found.mime, kind, async (add) => {
      for (let from = 0; from < found.size; from += CHUNK_BYTES) await add(await askPage<string>('blob-piece', { address, from }))
    })
  } finally {
    await askPage('blob-close', { address })
  }
}
