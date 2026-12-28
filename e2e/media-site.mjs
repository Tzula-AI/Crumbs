import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const TYPES = { '.html': 'text/html', '.mp4': 'video/mp4', '.m4s': 'video/iso.segment', '.ts': 'video/mp2t', '.m3u8': 'application/vnd.apple.mpegurl', '.mpd': 'application/dash+xml', '.mp3': 'audio/mpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.gif': 'image/gif' }
const ffmpeg = (...args) => run('ffmpeg', ['-v', 'error', '-y', ...args.flat()])

const film = (picture, tone, seconds) => ['-f', 'lavfi', '-i', `${picture}=size=1280x720:rate=25:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=${tone}:sample_rate=48000:duration=${seconds}`]
const coded = ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest']
const hls = (dir, ...more) => [...more, '-hls_time', '2', '-hls_playlist_type', 'vod', join(dir, 'list.m3u8')]

async function makeStreams(dir) {
  const at = (name) => join(dir, name)
  for (const name of ['ts', 'fmp4', 'aes', 'bytes', 'dash', 'other', 'live', 'locked']) await mkdir(at(name))
  await Promise.all([
    ffmpeg(film('testsrc2', 440, 12), coded, '-movflags', '+faststart', at('large.mp4')),
    ffmpeg(film('smptebars', 660, 9), coded, '-movflags', '+faststart', at('other.mp4'))
  ])
  await writeFile(at('aes/key.bin'), randomBytes(16))
  await writeFile(at('aes/info'), `key.bin\n${at('aes/key.bin')}\n`)
  const large = ['-i', at('large.mp4')]
  const whole = ['-c', 'copy', '-movflags', 'frag_keyframe+empty_moov+default_base_moof']
  await Promise.all([
    ffmpeg(large, '-vf', 'scale=640:360', coded, '-movflags', '+faststart', at('small.mp4')),
    ffmpeg(large, whole, at('large.whole.mp4')),
    ffmpeg('-i', at('other.mp4'), whole, at('other.whole.mp4')),
    ffmpeg(large, '-c', 'copy', hls(at('ts'))),
    ffmpeg('-i', at('other.mp4'), '-c', 'copy', hls(at('other'))),
    ffmpeg(large, '-c', 'copy', hls(at('aes'), '-hls_key_info_file', at('aes/info'))),
    ffmpeg(large, '-c', 'copy', hls(at('bytes'), '-hls_segment_type', 'fmp4', '-hls_flags', 'single_file')),
    ffmpeg(large, '-map', '0', '-c', 'copy', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4', '-var_stream_map', 'v:0,agroup:a a:0,agroup:a', '-master_pl_name', 'main.m3u8', at('fmp4/s%v.m3u8')),
    ffmpeg(large, '-vf', 'scale=640:360', coded, '-an', hls(at('fmp4'), '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'low.mp4', '-hls_segment_filename', at('fmp4/low%d.m4s'))),
    ffmpeg(large, '-map', '0:v', '-map', '0:a', '-map', '0:v', '-c', 'copy', '-c:v:1', 'libx264', '-s:v:1', '640x360', '-g', '50', '-seg_duration', '2', '-adaptation_sets', 'id=0,streams=0,2 id=1,streams=1', '-f', 'dash', at('dash/list.mpd'))
  ])
  const main = await readFile(at('fmp4/main.m3u8'), 'utf8')
  await writeFile(at('fmp4/main.m3u8'), `${main.trimEnd()}\n#EXT-X-STREAM-INF:BANDWIDTH=300000,RESOLUTION=640x360,CODECS="avc1.64001f,mp4a.40.2",AUDIO="group_a"\nlist.m3u8\n`)
  const [one, two] = await Promise.all(['ts', 'other'].map(async (name) => (await readFile(at(`${name}/list.m3u8`), 'utf8')).replace(/^(list\d+\.ts)$/gm, `../${name}/$1`)))
  await writeFile(at('ts/joined.m3u8'), one.replace('#EXT-X-ENDLIST', '#EXT-X-DISCONTINUITY').trimEnd() + '\n' + two.slice(two.indexOf('#EXTINF')))
  await writeFile(at('live/list.m3u8'), one.replace(/#EXT-X-(ENDLIST|PLAYLIST-TYPE:VOD)\n/g, ''))
  await writeFile(at('locked/list.m3u8'), one.replace('#EXTINF', '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://film",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF'))
}

const PLAYER = `
  const play = async (id, list, film, duration) => {
    const video = document.getElementById(id)
    const source = new MediaSource()
    video.src = URL.createObjectURL(source)
    await new Promise((done) => source.addEventListener('sourceopen', done, { once: true }))
    if (list) await (await fetch(list)).text()
    const buffer = source.addSourceBuffer('video/mp4; codecs="avc1.64001f, mp4a.40.2"')
    buffer.appendBuffer(await (await fetch(film)).arrayBuffer())
    await new Promise((done) => buffer.addEventListener('updateend', done, { once: true }))
    if (duration) source.duration = duration
    else source.endOfStream()
  }`
const page = (body, script = '') => `<!doctype html><meta charset="utf-8"><title>Films</title><style>body{margin:0;background:#14161a}video{position:absolute;left:40px;top:30px;width:480px;height:270px}#second{top:340px}</style>${body}<script>${PLAYER}\nwindow.ready = (async () => { ${script} })()</script>`
const one = '<video id="film" muted playsinline></video>'
const PAGES = {
  'two-sizes': page('<video id="film" muted><source src="small.mp4" type="video/mp4"><source src="large.mp4" type="video/mp4"></video>'),
  'hls-ts': page(one, "await play('film', 'ts/list.m3u8', 'large.whole.mp4')"),
  'hls-parts': page(one, "await play('film', 'fmp4/main.m3u8', 'large.whole.mp4')"),
  'hls-aes': page(one, "await play('film', 'aes/list.m3u8', 'large.whole.mp4')"),
  'hls-bytes': page('<div data-player="{&quot;src&quot;:&quot;/originals/bytes/list.m3u8&quot;}"><video id="film" muted></video></div>'.replace('/originals', '//HOST/originals'), "await play('film', '', 'large.whole.mp4')"),
  dash: page(one, "await play('film', 'dash/list.mpd', 'large.whole.mp4')"),
  two: page(`${one}<video id="second" muted playsinline></video>`, "await play('film', 'ts/list.m3u8', 'large.whole.mp4'); await play('second', 'other/list.m3u8', 'other.whole.mp4')"),
  twins: page(`${one}<video id="second" muted playsinline></video>`, "await play('film', 'ts/list.m3u8', 'other.whole.mp4'); await play('second', 'other/list.m3u8', 'other.whole.mp4')"),
  joined: page(one, "await play('film', 'ts/joined.m3u8', 'large.whole.mp4', 21)"),
  live: page(one, "await play('film', 'live/list.m3u8', 'large.whole.mp4', Infinity)"),
  locked: page(one, "await play('film', 'locked/list.m3u8', 'large.whole.mp4')"),
  member: page(one, "document.cookie = 'member=yes; path=/'; await play('film', 'member/list.m3u8', 'large.whole.mp4')")
}

export async function openMediaSite() {
  const dir = await mkdtemp(join(tmpdir(), 'crumbs-media-'))
  await makeStreams(dir)
  const failing = new Map()
  return {
    dir,
    failOnce: (name) => failing.set(name, 2),
    async answer(request, response) {
      const { pathname } = new URL(request.url, 'http://localhost')
      if (!pathname.startsWith('/originals/')) return false
      const name = normalize(pathname).slice('/originals/'.length)
      const inside = PAGES[name.replace(/\.html$/, '')]
      if (inside) return response.writeHead(200, { 'Content-Type': 'text/html' }).end(inside.replace('//HOST', `http://${request.headers.host}`)), true
      const isMember = name.startsWith('member/')
      if (isMember && !/member=yes/.test(request.headers.cookie ?? '')) return response.writeHead(403).end(), true
      const left = failing.get(name) ?? 0
      if (left > 0) return failing.set(name, left - 1), response.writeHead(503).end(), true
      const path = join(dir, isMember ? name.replace('member/', 'ts/') : name)
      const found = await stat(path).catch(() => null)
      if (!found?.isFile()) return response.writeHead(404).end(), true
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '') ?? []
      const start = Number(from ?? 0)
      const end = to ? Math.min(Number(to), found.size - 1) : found.size - 1
      if (start >= found.size) return response.writeHead(416, { 'Content-Range': `bytes */${found.size}` }).end(), true
      response.writeHead(from ? 206 : 200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...(from && { 'Content-Range': `bytes ${start}-${end}/${found.size}` }) })
      createReadStream(path, { start, end }).pipe(response)
      return true
    },
    close: () => rm(dir, { recursive: true, force: true })
  }
}
