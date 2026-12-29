import { expect, test } from 'vitest'
import { readDash, secondsOf } from '../../extension/src/streams/dash'
import { isStreamList, readHls, type Stream } from '../../extension/src/streams/lists'
import { streamOf, type Player } from '../../extension/src/streams/match'

const HERE = 'https://video.example/show/list.mpd'
const mpd = (inside: string, facts = 'type="static" mediaPresentationDuration="PT10S"') => `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" ${facts}>${inside}</MPD>`
const video = (inside: string, facts = '') => `<AdaptationSet mimeType="video/mp4"><Representation id="v1" bandwidth="900" codecs="avc1.64001f" width="1280" height="720" ${facts}>${inside}</Representation></AdaptationSet>`
const addresses = (list: string) => readDash(list, HERE)!.tracks[0].parts.flatMap(({ pieces }) => pieces.map(({ address }) => address.replace('https://video.example/show/', '')))

test('a dash template with a length counts its pieces from the length of the video', () => {
  const list = mpd(`<Period><AdaptationSet contentType="video"><SegmentTemplate timescale="1000" duration="4000" startNumber="5" initialization="$RepresentationID$/i.mp4" media="$RepresentationID$/$Number%03d$-$Bandwidth$.m4s"/><Representation id="v1" bandwidth="900" codecs="avc1.64001f" width="1280" height="720"/></AdaptationSet></Period>`)
  expect(addresses(list)).toEqual(['v1/i.mp4', 'v1/005-900.m4s', 'v1/006-900.m4s', 'v1/007-900.m4s'])
})

test('a dash timeline repeats, jumps and fills up to the end', () => {
  const list = mpd(`<Period>${video('<SegmentTemplate timescale="10" initialization="i.mp4" media="$Time$.m4s"><SegmentTimeline><S t="0" d="20" r="1"/><S t="50" d="25" r="-1"/></SegmentTimeline></SegmentTemplate>')}</Period>`)
  expect(addresses(list)).toEqual(['i.mp4', '0.m4s', '20.m4s', '50.m4s', '75.m4s'])
})

test('a dash list keeps its byte ranges and its base address', () => {
  const list = mpd(`<BaseURL>https://cdn.example/a/</BaseURL><Period>${video('<BaseURL>film.mp4</BaseURL><SegmentList><Initialization range="0-99"/><SegmentURL mediaRange="100-299"/><SegmentURL mediaRange="300-420"/></SegmentList>')}</Period>`)
  expect(readDash(list, HERE)!.tracks[0].parts[0].pieces).toEqual([[0, 99], [100, 299], [300, 420]].map(([from, to]) => ({ address: 'https://cdn.example/a/film.mp4', range: { from, to } })))
})

test('a dash file with an index is taken whole', () => {
  const list = mpd(`<Period>${video('<BaseURL>film.mp4?a=1&amp;b=2</BaseURL><SegmentBase indexRange="700-900"><Initialization range="0-699"/></SegmentBase>')}</Period>`)
  expect(readDash(list, HERE)!.tracks[0].parts).toEqual([{ shift: 0, pieces: [{ address: 'https://video.example/show/film.mp4?a=1&b=2' }] }])
})

test('parts of a dash programme follow each other, and a track that is missing in one is left out', () => {
  const part = (name: string, facts: string) => `<Period ${facts}>${video(`<SegmentTemplate timescale="10" presentationTimeOffset="30" duration="50" media="${name}$Number$.m4s"/>`)}</Period>`
  const both = readDash(mpd(part('a', 'duration="PT5S"') + part('b', 'start="PT5S" duration="PT5S"')), HERE)!
  expect(both.tracks[0].parts.map(({ shift }) => shift)).toEqual([-3, 2])
  expect(readDash(mpd(part('a', 'duration="PT5S"') + '<Period duration="PT5S"></Period>'), HERE)!.tracks).toEqual([])
})

test('live and protected dash lists are known as such', () => {
  expect(readDash(mpd('', 'type="dynamic"'), HERE)).toMatchObject({ isLive: true, isProtected: false })
  expect(readDash(mpd('<Period><AdaptationSet mimeType="video/mp4"><cenc:ContentProtection schemeIdUri="x"/></AdaptationSet></Period>'), HERE)).toMatchObject({ isProtected: true })
  expect(readDash('<html></html>', HERE)).toBeNull()
  expect(secondsOf('P1DT2H3M4.5S')).toBe(93_784.5)
})

test('an hls list tells its sizes, length, whether it is live and whether it is protected', () => {
  const main = readHls('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="sound.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1920x1080,AUDIO="a"\nhigh/list.m3u8\n', 'https://video.example/a/main.m3u8')
  expect(main).toMatchObject({ isLive: false, variants: [{ address: 'https://video.example/a/high/list.m3u8', width: 1920, height: 1080 }], inner: ['https://video.example/a/sound.m3u8', 'https://video.example/a/high/list.m3u8'] })
  const pieces = (key: string, end = '#EXT-X-ENDLIST') => readHls(`#EXTM3U\n${key}\n#EXTINF:4.5,\na.ts\n#EXTINF:3,\nb.ts\n${end}`, 'https://video.example/a.m3u8')
  expect(pieces('#EXT-X-KEY:METHOD=AES-128,URI="key"')).toMatchObject({ duration: 7.5, isLive: false, isProtected: false })
  expect(pieces('', '').isLive).toBe(true)
  for (const key of ['#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://a",KEYFORMAT="com.apple.streamingkeydelivery"', '#EXT-X-KEY:METHOD=AES-128,URI="k",KEYFORMAT="com.example"', '#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES-CTR,URI="data:x"']) expect(pieces(key).isProtected).toBe(true)
  expect(pieces('#EXT-X-KEY:METHOD=AES-128,URI="k",KEYFORMAT="identity"').isProtected).toBe(false)
})

const stream = (name: string, duration: number, more: Partial<Stream> = {}): Stream => ({ address: `https://video.example/${name}.m3u8`, duration, isLive: false, isProtected: false, sizes: [{ width: 1920, height: 1080 }], inner: [], dash: null, ...more })
const player = (duration: Player['duration'], width = 1280, height = 720) => ({ duration, width, height })

test('a stream is only taken when it can be no other', () => {
  const [one, two] = [stream('one', 60), stream('two', 90)]
  expect(streamOf(player(60.3), [player(90)], [one, two], new Set())).toBe(one)
  expect(streamOf(player(75), [], [one, two], new Set())).toBeNull()
  expect(streamOf(player(60, 720, 1280), [], [one], new Set())).toBeNull()
  expect(streamOf(player(60), [player(60)], [one], new Set())).toBeNull()
  const twin = stream('twin', 60)
  expect(streamOf(player(60), [], [one, twin], new Set())).toBeNull()
  expect(streamOf(player(60), [player(60)], [one, twin], new Set([twin.address]))).toBe(twin)
  expect(streamOf(player(75), [], [one], new Set([one.address]))).toBeNull()
})

test('the list inside another list is not a second stream, and live only matches live', () => {
  const inner = stream('inner', 60)
  const outer = stream('outer', 60, { inner: [inner.address] })
  expect(streamOf(player(60), [], [inner, outer], new Set())).toBe(outer)
  const live = stream('live', 12, { isLive: true })
  expect(streamOf(player('endless'), [], [live, outer], new Set())).toBe(live)
  expect(streamOf(player(12), [], [live], new Set())).toBeNull()
})

test('a player that has not played yet is matched by its own list, or when it is alone with one video', () => {
  const [one, two] = [stream('one', 60), stream('two', 90)]
  const unplayed = player('unknown', 0, 0)
  expect(streamOf(unplayed, [], [one], new Set())).toBe(one)
  expect(streamOf(unplayed, [], [one, two], new Set())).toBeNull()
  expect(streamOf(unplayed, [unplayed], [one], new Set())).toBeNull()
  expect(streamOf(unplayed, [unplayed], [one, two], new Set([two.address]))).toBe(two)
})

test('several lists of one video count as one, and one protected list protects it', () => {
  const named = (path: string, more: Partial<Stream> = {}) => ({ ...stream('x', 60), address: `https://cdn.example/${path}`, ...more })
  const id = 'ccfaa6de-0af0-44cb'
  const large = named(`b/${id}/main.m3u8`, { sizes: [{ width: 3840, height: 2160 }] })
  expect(streamOf(player(60), [], [named(`a/${id}/main.mpd`), large], new Set())).toBe(large)
  const locked = named(`a/${id}/drm/main.mpd`, { isProtected: true })
  expect(streamOf(player(60), [], [locked, large], new Set())).toBe(locked)
  expect(streamOf(player(60), [], [named('account1234/one/main.m3u8'), named('account1234/two/main.m3u8'), { ...named('account1234/other/main.m3u8'), duration: 90 }], new Set())).toBeNull()
})

test('stream lists are known by their address', () => {
  for (const address of ['https://a.example/x.m3u8', 'https://a.example/x.MPD?t=1']) expect(isStreamList(address)).toBe(true)
  for (const address of ['https://a.example/x.mp4?next=y.m3u8', 'blob:https://a.example/x.m3u8', '']) expect(isStreamList(address)).toBe(false)
})
