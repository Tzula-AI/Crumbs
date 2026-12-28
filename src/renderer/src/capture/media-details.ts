export const WAVEFORM_BARS = 72
const POSTER_AT_SECONDS = 0.1
const LOAD_DEADLINE_MS = 15_000

export interface VideoDetails {
  poster: Uint8Array
  durationMs: number
  width: number
  height: number
}

export interface SoundDetails {
  durationMs: number
  waveform: number[]
}

export function loudnessBars(samples: Float32Array, count = WAVEFORM_BARS): number[] {
  const peaks = Array.from({ length: count }, (_, bar) => {
    let peak = 0
    const end = Math.floor(((bar + 1) * samples.length) / count)
    for (let index = Math.floor((bar * samples.length) / count); index < end; index++) peak = Math.max(peak, Math.abs(samples[index]))
    return peak
  })
  const loudest = Math.max(...peaks)
  return peaks.map((peak) => (loudest > 0.001 ? Math.round((peak / loudest) * 1000) / 1000 : 0))
}

export async function readSound(bytes: Uint8Array<ArrayBuffer>): Promise<SoundDetails> {
  const decoder = new OfflineAudioContext(1, 1, 48_000)
  const sound = await decoder.decodeAudioData(bytes.slice().buffer)
  const mixed = sound.getChannelData(0).slice()
  for (let channel = 1; channel < sound.numberOfChannels; channel++) {
    const other = sound.getChannelData(channel)
    for (let index = 0; index < mixed.length; index++) if (Math.abs(other[index]) > Math.abs(mixed[index])) mixed[index] = other[index]
  }
  return { durationMs: Math.round(sound.duration * 1000), waveform: loudnessBars(mixed) }
}

export async function pictureBytes(canvas: OffscreenCanvas): Promise<Uint8Array> {
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
  return new Uint8Array(await blob.arrayBuffer())
}

export async function readVideo(source: Blob): Promise<VideoDetails> {
  const address = URL.createObjectURL(source)
  const video = document.createElement('video')
  video.muted = true
  video.preload = 'auto'
  const until = (event: string) => new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Error('This video could not be read.')), LOAD_DEADLINE_MS)
    video.addEventListener(event, () => (clearTimeout(timer), done()), { once: true })
    video.addEventListener('error', () => (clearTimeout(timer), fail(new Error('This video could not be read.'))), { once: true })
  })
  try {
    const loaded = until('loadeddata')
    video.src = address
    await loaded
    if (!video.videoWidth || !Number.isFinite(video.duration)) throw new Error('This video could not be read.')
    const sought = until('seeked')
    video.currentTime = Math.min(POSTER_AT_SECONDS, video.duration / 2)
    await sought
    const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight)
    canvas.getContext('2d')!.drawImage(video, 0, 0)
    return { poster: await pictureBytes(canvas), durationMs: Math.round(video.duration * 1000), width: video.videoWidth, height: video.videoHeight }
  } finally {
    video.removeAttribute('src')
    URL.revokeObjectURL(address)
  }
}
