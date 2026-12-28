import { CHUNK_BYTES, LARGEST_FILE_BYTES, TOO_LARGE, type Line, type SentFile } from '@shared/bridge'
import { base64, upload } from '../files'
import type { StreamTargetChunk } from 'mediabunny'
import type { JoinedFile } from './join'

const SURE_SHARE = 0.05
const CLEARLY_OVER = 1.25

export async function sendJoined(line: Line, file: JoinedFile, onShare: (share: number) => void): Promise<SentFile> {
  return upload(line, file.mime, file.name, async (add) => {
    let written = 0
    let told = -1
    const sink = new WritableStream<StreamTargetChunk>({
      async write({ data, position }) {
        for (let from = 0; from < data.length; from += CHUNK_BYTES) await add(base64(data.subarray(from, from + CHUNK_BYTES)), position + from)
        written = Math.max(written, position + data.length)
      }
    })
    await file.writeTo(sink, (share) => {
      if (share > SURE_SHARE && written / share > LARGEST_FILE_BYTES * CLEARLY_OVER) throw new Error(TOO_LARGE)
      const percent = Math.floor(share * 100)
      if (percent > told) onShare((told = percent) / 100)
    })
  })
}
