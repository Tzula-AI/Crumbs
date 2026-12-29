import { openFile, sendAddress, sendBlob, type AskPage } from './files'
import { largerFirst } from './larger'
import type { OfferedPicture } from './page/offered'
import { isMoving, isSamePicture, lookAt } from './same-picture'
import type { Line, SentFile } from '@shared/bridge'

interface Picture {
  blob: Blob
  name: string
  isKnownSite: boolean
}

const MOST_ASKED = 10
const LOOK_DEADLINE_MS = 12_000
const LARGEST_LOOKED_AT = 80 * 1024 * 1024
const DRAWN = 'image/svg+xml'

async function get(address: string, isKnownSite: boolean, signal: AbortSignal): Promise<Picture | null> {
  const file = await openFile(address, 'picture', signal)
  if (!file) return null
  if (Number(file.response.headers.get('content-length') ?? 0) > LARGEST_LOOKED_AT) {
    await file.response.body?.cancel()
    return null
  }
  const blob = await file.response.blob().catch(() => null)
  return blob && { blob: blob.slice(0, blob.size, file.mime), name: file.name, isKnownSite }
}

async function largestSame(shown: Picture, others: Promise<Picture | null>[]): Promise<Picture> {
  if (shown.blob.type === DRAWN) return shown
  const [reference, moves] = [await lookAt(shown.blob), await isMoving(shown.blob)]
  reference?.close()
  let best = { picture: shown, area: reference ? reference.width * reference.height : 0 }
  for (const coming of others) {
    const picture = await coming
    if (!picture) continue
    if (picture.blob.type === DRAWN) {
      if (picture.isKnownSite) return picture
      continue
    }
    if (!reference || (moves && !(await isMoving(picture.blob)))) continue
    const looked = await lookAt(picture.blob)
    if (!looked) continue
    const area = looked.width * looked.height
    if ((area > best.area || (area === best.area && picture.blob.size > best.picture.blob.size)) && isSamePicture(reference, looked)) best = { picture, area }
    looked.close()
  }
  return best.picture
}

export async function sendPicture(line: Line, { shown, offered }: OfferedPicture, askPage: AskPage): Promise<SentFile | null> {
  if (!/^(https?|data):/.test(shown)) return sendAddress(line, shown, 'picture', askPage).catch(() => null)
  const signal = AbortSignal.timeout(LOOK_DEADLINE_MS)
  const candidates = largerFirst([shown, ...offered]).filter(({ address }) => address !== shown).slice(0, MOST_ASKED)
  const [first, ...others] = [get(shown, false, signal), ...candidates.map(({ address, isKnownSite }) => get(address, isKnownSite, signal).catch(() => null))]
  const reference = await first.catch(() => null)
  const chosen = reference ? await largestSame(reference, others) : (await Promise.all(others)).find((picture) => picture?.isKnownSite)
  return chosen ? sendBlob(line, chosen.blob, chosen.name).catch(() => null) : null
}
