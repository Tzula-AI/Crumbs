import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const TYPES = { '.html': 'text/html', '.mp4': 'video/mp4', '.m4s': 'video/iso.segment', '.ts': 'video/mp2t', '.m3u8': 'application/vnd.apple.mpegurl', '.mpd': 'application/dash+xml', '.mp3': 'audio/mpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.gif': 'image/gif' }
const ffmpeg = (...args) => run('ffmpeg', ['-v', 'error', '-y', ...args.flat()])

const film = (picture, tone, seconds) => ['-f', 'lavfi', '-i', `${picture}=size=1280x720:rate=25:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=${tone}:sample_rate=48000:duration=${seconds}`]
const coded = ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest']
const hls = (dir, ...more) => [...more, '-hls_time', '2', '-hls_playlist_type', 'vod', join(dir, 'list.m3u8')]

async function makePictures(dir) {
  const at = (name) => join(dir, name)
  const still = (picture, width, name) => ffmpeg('-f', 'lavfi', '-i', `${picture}=size=1600x1000`, '-frames:v', '1', '-vf', `scale=${width}:-1`, at(name))
  const moving = (picture, width, name) => ffmpeg('-f', 'lavfi', '-i', `${picture}=size=640x400:rate=5:duration=1`, '-vf', `scale=${width}:-1`, at(name))
  await Promise.all([still('testsrc2', 1600, 'photo.png'), still('testsrc2', 400, 'photo-400x250.png'), still('mandelbrot', 1600, 'other.png'), ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=1600x1000', '-frames:v', '1', '-vf', 'crop=1000:1000:120:0,scale=400:-1', at('top.png')), moving('testsrc2', 200, 'moving-200x125.gif'), moving('testsrc2', 640, 'moving.gif'), still('testsrc2', 1600, 'moving-still.png')])
  await writeFile(at('drawing.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" width="320" height="200"><rect width="320" height="200" fill="teal"/><circle cx="160" cy="100" r="60" fill="gold"/></svg>')
}

async function makeStreams(dir) {
  const at = (name) => join(dir, name)
  for (const name of ['ts', 'fmp4', 'aes', 'bytes', 'dash', 'other', 'live', 'locked']) await mkdir(at(name))
  await Promise.all([
    ffmpeg(film('testsrc2', 440, 12), coded, '-movflags', '+faststart', at('large.mp4')),
    ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=330:duration=6', at('whole.mp3')),
    ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=550:duration=3', at('other.mp3')),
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
const pictures = {
  srcset: '<img id="srcset" src="photo-400x250.png?a" srcset="photo-400x250.png?a 1x, photo.png?a 4x">',
  source: '<picture><source srcset="photo.png?b 1600w, photo-400x250.png?b 400w" sizes="320px"><img id="source" src="photo-400x250.png?b"></picture>',
  resized: '<img id="resized" src="resized/photo.png?w=400&amp;q=50">',
  cropped: '<img id="cropped" src="cropped/photo.png?rect=0,0,800,500&amp;w=400" style="object-fit:contain">',
  swapped: '<img id="swapped" src="swapped/photo.png?w=400">',
  linked: '<a href="photo.png?c"><img id="linked" src="photo-400x250.png?c&amp;s=0123456789abcdef0123"></a>',
  mislinked: '<a href="other.png"><img id="mislinked" src="photo-400x250.png?d&amp;s=0123456789abcdef0123"></a>',
  lazy: '<img id="lazy" data-full="photo.png?e" src="photo-400x250.png?e&amp;s=0123456789abcdef0123">',
  drawing: '<img id="drawing" src="drawing.svg">',
  moving: '<a href="moving-still.png"><img id="moving" src="moving-200x125.gif"></a>'
}
const SYNTH = `const player = new AudioContext()
    const [loud] = await Promise.all(['whole.mp3'EXTRA].map(async (name) => player.decodeAudioData(await (await fetch(name)).arrayBuffer())))
    const source = new AudioBufferSourceNode(player, { buffer: loud, loop: true })
    source.connect(player.destination)
    source.start()
    window.quiet = () => player.close()`
const PAGES = {
  sound: page('', SYNTH.replace('EXTRA', '')),
  sounds: page('', SYNTH.replace('EXTRA', ", 'other.mp3'")),
  pictures: `<!doctype html><meta charset="utf-8"><title>Pictures</title><style>body{margin:10px;display:grid;grid-template-columns:repeat(4,256px);gap:12px}img{width:256px;height:160px;display:block}</style>${Object.values(pictures).join('')}`,
  'two-sizes': page('<video id="film" muted><source src="small.mp4" type="video/mp4"><source src="large.mp4" type="video/mp4"></video>'),
  'hls-ts': page(one, "await play('film', 'ts/list.m3u8', 'large.whole.mp4')"),
  'hls-parts': page(one, "await play('film', 'fmp4/main.m3u8', 'large.whole.mp4')"),
  'hls-aes': page(one, "await play('film', 'aes/list.m3u8', 'large.whole.mp4')"),
  'hls-bytes': page('<div data-player="{&quot;src&quot;:&quot;/originals/bytes/list.m3u8&quot;}"><video id="film" muted></video></div>'.replace('/originals', '//HOST/originals'), "await play('film', '', 'large.whole.mp4')"),
  dash: page(one, "await play('film', 'dash/list.mpd', 'large.whole.mp4')"),
  hidden: page('<div id="film" style="position:absolute;left:40px;top:30px;width:480px;height:270px"></div>', `
    const inside = document.getElementById('film').attachShadow({ mode: 'open' })
    inside.innerHTML = '<style>video{width:480px;height:270px}</style><video id="inner" muted></video>'
    const real = document.getElementById.bind(document)
    document.getElementById = (id) => id === 'film' ? inside.getElementById('inner') : real(id)
    await play('film', 'ts/list.m3u8', 'large.whole.mp4')`),
  two: page(`${one}<video id="second" muted playsinline></video>`, "await play('film', 'ts/list.m3u8', 'large.whole.mp4'); await play('second', 'other/list.m3u8', 'other.whole.mp4')"),
  twins: page(`${one}<video id="second" muted playsinline></video>`, "await play('film', 'ts/list.m3u8', 'other.whole.mp4'); await play('second', 'other/list.m3u8', 'other.whole.mp4')"),
  joined: page(one, "await play('film', 'ts/joined.m3u8', 'large.whole.mp4', 21)"),
  live: page(one, "await play('film', 'live/list.m3u8', 'large.whole.mp4', Infinity)"),
  slow: page(one, "await play('film', 'slow/list.m3u8', 'large.whole.mp4')"),
  locked: page(one, "await play('film', 'locked/list.m3u8', 'large.whole.mp4')"),
  member: page(one, "document.cookie = 'member=yes; path=/'; await play('film', 'member/list.m3u8', 'large.whole.mp4')")
}

export async function openMediaSite() {
  const dir = await mkdtemp(join(tmpdir(), 'crumbs-media-'))
  await Promise.all([makeStreams(dir), makePictures(dir)])
  const failing = new Map()
  const silent = new Set()
  return {
    dir,
    faultsLeft: () => silent.size + [...failing.values()].reduce((sum, left) => sum + left, 0),
    fallSilentOnce: (name) => silent.add(name),
    failOnce: (name) => failing.set(name, 2),
    async answer(request, response) {
      const { pathname } = new URL(request.url, 'http://localhost')
      if (!pathname.startsWith('/originals/')) return false
      const name = normalize(pathname).slice('/originals/'.length)
      response.setHeader('Cache-Control', 'no-store')
      const inside = PAGES[name.replace(/\.html$/, '')]
      if (inside) return response.writeHead(200, { 'Content-Type': 'text/html' }).end(inside.replace('//HOST', `http://${request.headers.host}`)), true
      const isMember = name.startsWith('member/')
      if (isMember && !/member=yes/.test(request.headers.cookie ?? '')) return response.writeHead(403).end(), true
      const left = failing.get(name) ?? 0
      if (left > 0) return failing.set(name, left - 1), response.writeHead(503).end(), true
      if (/^(resized|swapped|cropped)\//.test(name)) {
        const isSmall = new URL(request.url, 'http://localhost').searchParams.has('w')
        const picture = await readFile(join(dir, isSmall ? (name.startsWith('cropped') ? 'top.png' : 'photo-400x250.png') : name.startsWith('swapped') ? 'other.png' : 'photo.png'))
        return response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': picture.length }).end(picture), true
      }
      const isSlow = name.startsWith('slow/')
      if (isSlow && name.endsWith('.ts')) await sleep(1500)
      const path = join(dir, isMember || isSlow ? name.replace(/^(member|slow)\//, 'ts/') : name)
      const found = await stat(path).catch(() => null)
      if (!found?.isFile()) return response.writeHead(404).end(), true
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '') ?? []
      const start = Number(from ?? 0)
      const end = to ? Math.min(Number(to), found.size - 1) : found.size - 1
      if (start >= found.size) return response.writeHead(416, { 'Content-Range': `bytes */${found.size}` }).end(), true
      response.writeHead(from ? 206 : 200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...(from && { 'Content-Range': `bytes ${start}-${end}/${found.size}` }) })
      if (silent.delete(name)) return response.write((await readFile(path)).subarray(start, start + Math.floor((end - start) / 2))), true
      createReadStream(path, { start, end }).pipe(response)
      return true
    },
    close: () => rm(dir, { recursive: true, force: true })
  }
}
