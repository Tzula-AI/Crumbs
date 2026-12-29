export const WAVEFORM_BARS = 72
const POSTER_AT_SECONDS = 0.1
const LOAD_DEADLINE_MS = 15_000
const LONGEST_WAVEFORM_MS = 10 * 60_000
const PAST_ANY_END_SECONDS = 1e9
const UNREADABLE = 'This file could not be read.'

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

export function loudnessBars(channels: readonly Float32Array[], count = WAVEFORM_BARS): number[] {
  const peaks = Array.from({ length: count }, (_, bar) => {
    let peak = 0
    for (const samples of channels) {
      const end = Math.floor(((bar + 1) * samples.length) / count)
      for (let index = Math.floor((bar * samples.length) / count); index < end; index++) peak = Math.max(peak, Math.abs(samples[index]))
    }
    return peak
  })
  const loudest = Math.max(...peaks)
  return peaks.map((peak) => (loudest > 0.001 ? Math.round((peak / loudest) * 1000) / 1000 : 0))
}

export async function durationOf(address: string): Promise<number> {
  const audio = new Audio()
  audio.preload = 'metadata'
  try {
    const known = eventOf(audio, 'loadedmetadata')
    audio.src = address
    await known
    if (!Number.isFinite(audio.duration)) {
      const measured = eventOf(audio, 'durationchange')
      audio.currentTime = PAST_ANY_END_SECONDS
      await measured
    }
    const durationMs = Math.round(audio.duration * 1000)
    if (!Number.isFinite(durationMs) || durationMs <= 0) throw new Error(UNREADABLE)
    return durationMs
  } finally {
    audio.removeAttribute('src')
    audio.load()
  }
}

export async function readSound(source: Blob): Promise<SoundDetails> {
  const address = URL.createObjectURL(source)
  try {
    const durationMs = await durationOf(address)
    return { durationMs, waveform: durationMs <= LONGEST_WAVEFORM_MS ? await waveformOf(source).catch(() => []) : [] }
  } finally {
    URL.revokeObjectURL(address)
  }
}

async function waveformOf(source: Blob): Promise<number[]> {
  const sound = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(await source.arrayBuffer())
  return loudnessBars(Array.from({ length: sound.numberOfChannels }, (_, channel) => sound.getChannelData(channel)))
}

function eventOf(media: HTMLMediaElement, name: string): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  const fail = () => reject(new Error(UNREADABLE))
  const timer = setTimeout(fail, LOAD_DEADLINE_MS)
  media.addEventListener(name, () => resolve(), { once: true })
  media.addEventListener('error', fail, { once: true })
  return promise.finally(() => clearTimeout(timer))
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
  try {
    const loaded = eventOf(video, 'loadeddata')
    video.src = address
    await loaded
    if (!video.videoWidth || !Number.isFinite(video.duration)) throw new Error(UNREADABLE)
    const sought = eventOf(video, 'seeked')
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
