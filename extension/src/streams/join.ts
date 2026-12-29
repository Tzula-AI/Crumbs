import {
  ADTS, CustomPathedSource, EncodedAudioPacketSource, EncodedPacketSink, EncodedVideoPacketSource, HLS, Input, MP3, MP4, MPEG_TS, Mp4OutputFormat, Output, QTFF, ReadableStreamSource, StreamTarget, UrlSource, WEBM, WebMOutputFormat,
  type AudioCodec, type InputAudioTrack, type InputTrack, type InputVideoTrack, type StreamTargetChunk, type VideoCodec
} from 'mediabunny'
import type { DashTrack } from './dash'
import { joinedPieces, waitBefore, watchedFetch } from './fetching'
import type { Stream } from './lists'

interface Lane {
  tracks: { track: InputTrack; shift: number }[]
  codec: string
}

export interface JoinedFile {
  mime: string
  name: string
  width: number
  height: number
  writeTo(sink: WritableStream<StreamTargetChunk>, onShare: (share: number) => void): Promise<void>
  close(): void
}

const FORMATS = [HLS, MPEG_TS, MP4, QTFF, WEBM, ADTS, MP3]
const VIDEO_CHOICE = ['avc', 'vp9', 'av1', 'vp8']
const SOUND_CHOICE = ['aac', 'opus', 'mp3', 'vorbis', 'flac']
const WEB_ONLY = new Set(['vp8', 'vp9', 'opus', 'vorbis'])
const WRITE_BYTES = 3 * 1024 * 1024
const CACHE_BYTES = 16 * 1024 * 1024
const LONGEST_OVERLAP_S = 1
const UNREADABLE = 'This stream could not be read, so it was not saved.'

const fromAddress = (address: string) => new UrlSource(address, { fetchFn: watchedFetch as typeof fetch, getRetryDelay: (attempts) => { const wait = waitBefore(attempts); return wait === null ? null : wait / 1000 }, maxCacheSize: CACHE_BYTES })

function bestOf<T extends { codec: string; score: number }>(tracks: T[], codecs: string[]): T | undefined {
  return tracks.filter(({ codec }) => codecs.includes(codec)).toSorted((one, other) => other.score - one.score || codecs.indexOf(one.codec) - codecs.indexOf(other.codec))[0]
}

async function measured<T extends InputTrack>(tracks: T[], pixelsOf: (track: T) => Promise<number>) {
  return Promise.all(tracks.map(async (track) => {
    const [codec, pixels, bitrate] = await Promise.all([track.getCodec(), pixelsOf(track), track.getAverageBitrate().then(async (average) => average ?? track.getBitrate())])
    return { track, codec: codec ?? '', score: pixels * 1e9 + (bitrate ?? 0) }
  }))
}

const pixelsIn = async (track: InputVideoTrack) => (await track.getDisplayWidth()) * (await track.getDisplayHeight())

async function hlsLanes(input: Input, kind: 'video' | 'sound'): Promise<Lane[]> {
  const video = kind === 'video' ? bestOf(await measured(await input.getVideoTracks(), pixelsIn), VIDEO_CHOICE) : undefined
  if (kind === 'video' && !video) throw new Error(UNREADABLE)
  const sounds: InputAudioTrack[] = video ? await video.track.getPairableAudioTracks() : await input.getAudioTracks()
  const primary = video ? await video.track.getPrimaryPairableAudioTrack() : await input.getPrimaryAudioTrack()
  const [language, name] = primary ? await Promise.all([primary.getLanguageCode(), primary.getName()]) : ['', '']
  const same = await Promise.all(sounds.map(async (track) => (await track.getLanguageCode()) === language && (await track.getName()) === name))
  const sound = bestOf(await measured(sounds.filter((_, index) => same[index]), async () => 0), SOUND_CHOICE) ?? bestOf(await measured(sounds, async () => 0), SOUND_CHOICE)
  if (sounds.length && !sound) throw new Error(UNREADABLE)
  return [video, sound].filter((chosen) => chosen !== undefined).map(({ track, codec }) => ({ codec, tracks: [{ track, shift: 0 }] }))
}

const CODEC_NAMES: [RegExp, string][] = [[/^avc[13]/, 'avc'], [/^(vp09|vp9)/, 'vp9'], [/^av01/, 'av1'], [/^vp0?8/, 'vp8'], [/^mp4a\.(40|67)/, 'aac'], [/^opus/i, 'opus'], [/^(mp3|mp4a\.(69|6b))/i, 'mp3'], [/^vorbis/, 'vorbis'], [/^flac/i, 'flac']]
const codecIn = (codecs: string) => CODEC_NAMES.find(([pattern]) => pattern.test(codecs))?.[1] ?? ''

async function dashLane(tracks: DashTrack[], kind: DashTrack['kind'], signal: AbortSignal, opened: Input[]): Promise<Lane[]> {
  const own = tracks.filter((track) => track.kind === kind).map((track) => ({ track, codec: codecIn(track.codecs), score: track.width * track.height * 1e9 + track.bandwidth }))
  const best = bestOf(own, kind === 'video' ? VIDEO_CHOICE : SOUND_CHOICE)
  if (own.length && !best) throw new Error(UNREADABLE)
  if (!best) return []
  const parts = await Promise.all(best.track.parts.map(async ({ pieces, shift }) => {
    const isWhole = pieces.length === 1 && !pieces[0].range
    const input = new Input({ formats: FORMATS, source: isWhole ? fromAddress(pieces[0].address) : new ReadableStreamSource(joinedPieces(pieces, signal), { maxCacheSize: CACHE_BYTES }) })
    opened.push(input)
    const track = kind === 'video' ? await input.getPrimaryVideoTrack() : await input.getPrimaryAudioTrack()
    if (!track) throw new Error(UNREADABLE)
    return { track, shift }
  }))
  return [{ codec: best.codec, tracks: parts }]
}

async function copyLane({ tracks }: Lane, source: EncodedVideoPacketSource | EncodedAudioPacketSource, start: number, signal: AbortSignal, onTime: (time: number) => void): Promise<void> {
  let latest = -Infinity
  let nudge = 0
  for (const { track, shift } of tracks) {
    const decoderConfig = await (track as InputVideoTrack).getDecoderConfig()
    if (!decoderConfig) throw new Error(UNREADABLE)
    let meta: { decoderConfig: VideoDecoderConfig } | undefined = { decoderConfig }
    for await (const packet of new EncodedPacketSink(track).packets()) {
      signal.throwIfAborted()
      let timestamp = packet.timestamp + shift - start + nudge
      const overlap = latest - timestamp
      if (packet.type === 'key' && overlap >= 0) {
        if (overlap > LONGEST_OVERLAP_S) throw new Error(UNREADABLE)
        if (track.isAudioTrack()) continue
        nudge += overlap + packet.duration
        timestamp += overlap + packet.duration
      }
      latest = Math.max(latest, timestamp)
      await source.add(packet.clone({ timestamp }), meta as never)
      meta = undefined
      onTime(timestamp)
    }
  }
  source.close()
}

export async function openStream({ address, dash, duration }: Stream, kind: 'video' | 'sound', signal: AbortSignal): Promise<JoinedFile> {
  const opened: Input[] = []
  const close = () => { for (const input of opened) input.dispose() }
  signal.addEventListener('abort', close, { once: true })
  try {
    let lanes: Lane[]
    if (dash) {
      const [videos, sounds] = [kind === 'video' ? await dashLane(dash.tracks, 'video', signal, opened) : [], await dashLane(dash.tracks, 'sound', signal, opened)]
      lanes = [...videos, ...sounds]
      if (kind === 'video' && !videos.length) throw new Error(UNREADABLE)
    } else {
      const input = new Input({ formats: FORMATS, formatOptions: { hls: { offsetTimestampsByDateTime: false } }, source: new CustomPathedSource(address, ({ path }) => fromAddress(path)) })
      opened.push(input)
      lanes = await hlsLanes(input, kind)
    }
    if (!lanes.length) throw new Error(UNREADABLE)
    const [{ tracks: [{ track: first }] }] = lanes
    const [width, height] = first.isVideoTrack() ? [await first.getDisplayWidth(), await first.getDisplayHeight()] : [0, 0]
    const isWeb = lanes.every(({ codec }) => WEB_ONLY.has(codec))
    const mime = `${width ? 'video' : 'audio'}/${isWeb ? 'webm' : 'mp4'}`
    return {
      mime, width, height, close,
      name: `${width ? 'video' : 'sound'}.${isWeb ? 'webm' : width ? 'mp4' : 'm4a'}`,
      async writeTo(sink, onShare) {
        const output = new Output({ format: isWeb ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(sink, { chunked: true, chunkSize: WRITE_BYTES }) })
        const stop = () => void output.cancel().catch(() => {})
        signal.addEventListener('abort', stop, { once: true })
        try {
          const starts = await Promise.all(lanes.map(async ({ tracks: [{ track, shift }] }) => (await track.getFirstTimestamp()) + shift))
          const start = Math.min(...starts)
          const reached = lanes.map(() => 0)
          const sources = lanes.map(({ codec, tracks: [{ track }] }) => {
            if (track.isVideoTrack()) {
              const source = new EncodedVideoPacketSource(codec as VideoCodec)
              output.addVideoTrack(source)
              return source
            }
            const source = new EncodedAudioPacketSource(codec as AudioCodec)
            output.addAudioTrack(source)
            return source
          })
          await output.start()
          await Promise.all(lanes.map((lane, index) => copyLane(lane, sources[index], start, signal, (time) => {
            reached[index] = time
            onShare(Math.min(1, Math.max(0, Math.min(...reached) / duration)))
          })))
          if (!isWholeLength(Math.max(...reached), duration)) throw new Error('Part of this stream was missing, so it was not saved.')
          await output.finalize()
        } catch (error) {
          stop()
          throw signal.aborted ? signal.reason : error
        } finally {
          signal.removeEventListener('abort', stop)
          close()
        }
      }
    }
  } catch (error) {
    close()
    throw signal.aborted ? signal.reason : error
  }
}

const isWholeLength = (reached: number, duration: number) => reached >= duration * 0.99 - 1.5
