import type { Recorded, RecordingPlan } from '@shared/capture'
import { pictureBytes, readSound } from '@shared/media-details'
import { finishWebm } from './webm'

const FRAMES_PER_SECOND = 30
const OVERLAY_CLEARED_MS = 120
const BITS_PER_PIXEL = 0.14
const VIDEO_BITS = { least: 2_000_000, most: 18_000_000 }
const SOUND_BITS = 160_000
const VIDEO_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus']
const SOUND_TYPE = 'audio/webm;codecs=opus'
const PLAIN_SOUND: MediaTrackConstraints = { echoCancellation: false, autoGainControl: false, noiseSuppression: false, channelCount: 2 }

export interface Recorder {
  level(): number
  stop(): Promise<Recorded>
  cancel(): void
}

export async function startRecording(plan: RecordingPlan): Promise<Recorder> {
  const source = await openSource(plan)
  try {
    return plan.isSoundOnly ? recordSound(source) : await recordRegion(source, plan)
  } catch (error) {
    stopTracks(source)
    throw error
  }
}

async function openSource({ isSoundOnly, hidesPointer }: RecordingPlan): Promise<MediaStream> {
  if (isSoundOnly) {
    const source = await navigator.mediaDevices.getDisplayMedia({ video: false, audio: PLAIN_SOUND })
    if (source.getAudioTracks().length) return source
    throw new Error('The sound of this computer could not be recorded.')
  }
  const video = { frameRate: { ideal: FRAMES_PER_SECOND, max: FRAMES_PER_SECOND }, ...(hidesPointer ? { cursor: 'never' } : {}) }
  return navigator.mediaDevices.getDisplayMedia({ video, audio: PLAIN_SOUND }).catch(() => navigator.mediaDevices.getDisplayMedia({ video, audio: false }))
}

function recordSound(source: MediaStream): Recorder {
  const meter = levelMeter(source)
  const recording = collect(source, { mimeType: SOUND_TYPE, audioBitsPerSecond: SOUND_BITS })
  const close = () => {
    stopTracks(source)
    meter.close()
  }
  return {
    level: meter.level,
    cancel: close,
    async stop() {
      const { bytes, durationMs } = finishWebm(await recording.finish())
      close()
      const { waveform } = await readSound(new Blob([bytes], { type: 'audio/webm' }))
      return { kind: 'sound', bytes, mime: 'audio/webm', durationMs, waveform }
    }
  }
}

async function recordRegion(source: MediaStream, { screen, region }: RecordingPlan): Promise<Recorder> {
  const video = document.createElement('video')
  video.muted = true
  video.srcObject = new MediaStream(source.getVideoTracks())
  const firstFrame = new Promise((done) => video.requestVideoFrameCallback(done))
  await video.play()
  await firstFrame
  await new Promise((done) => setTimeout(done, OVERLAY_CLEARED_MS))

  const scaleX = video.videoWidth / screen.width
  const scaleY = video.videoHeight / screen.height
  const cut = { x: Math.round(region.x * scaleX), y: Math.round(region.y * scaleY), width: evenPixels(region.width * scaleX), height: evenPixels(region.height * scaleY) }
  const canvas = document.createElement('canvas')
  canvas.width = cut.width
  canvas.height = cut.height
  const pen = canvas.getContext('2d', { alpha: false, desynchronized: true })!
  const draw = () => pen.drawImage(video, cut.x, cut.y, cut.width, cut.height, 0, 0, cut.width, cut.height)
  draw()
  const poster = new OffscreenCanvas(cut.width, cut.height)
  poster.getContext('2d')!.drawImage(canvas, 0, 0)

  const drawing = setInterval(draw, 1000 / FRAMES_PER_SECOND)
  const meter = levelMeter(source)
  const wantedBits = cut.width * cut.height * FRAMES_PER_SECOND * BITS_PER_PIXEL
  const mimeType = VIDEO_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
  const recording = collect(new MediaStream([...canvas.captureStream(FRAMES_PER_SECOND).getTracks(), ...source.getAudioTracks()]), {
    mimeType, videoBitsPerSecond: Math.min(VIDEO_BITS.most, Math.max(VIDEO_BITS.least, wantedBits)), audioBitsPerSecond: SOUND_BITS
  })
  const close = () => {
    clearInterval(drawing)
    stopTracks(source)
    meter.close()
    video.srcObject = null
  }
  return {
    level: meter.level,
    cancel: close,
    async stop() {
      const { bytes, durationMs } = finishWebm(await recording.finish())
      close()
      return { kind: 'video', bytes, mime: 'video/webm', poster: await pictureBytes(poster), durationMs, width: cut.width, height: cut.height }
    }
  }
}

const evenPixels = (length: number) => Math.max(2, Math.round(length / 2) * 2)
const stopTracks = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop())

function collect(stream: MediaStream, options: MediaRecorderOptions): { finish(): Promise<Uint8Array> } {
  const recorder = new MediaRecorder(stream, options)
  const chunks: Blob[] = []
  recorder.addEventListener('dataavailable', ({ data }) => chunks.push(data))
  const stopped = new Promise<void>((done, fail) => {
    recorder.addEventListener('stop', () => done(), { once: true })
    recorder.addEventListener('error', () => fail(new Error('The recording stopped unexpectedly.')), { once: true })
  })
  stopped.catch(() => {})
  recorder.start()
  return {
    async finish() {
      if (recorder.state !== 'inactive') recorder.stop()
      await stopped
      return new Uint8Array(await new Blob(chunks).arrayBuffer())
    }
  }
}

function levelMeter(stream: MediaStream): { level(): number; close(): void } {
  if (!stream.getAudioTracks().length) return { level: () => 0, close: () => {} }
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 2048
  context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  return {
    level() {
      analyser.getFloatTimeDomainData(samples)
      return samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)
    },
    close: () => void context.close()
  }
}
