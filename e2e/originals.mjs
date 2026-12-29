import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const FRAMES_A_SECOND = 25

const read = (args) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', ...args], { maxBuffer: 1 << 28 }).toString())

async function checkFile(library, item, wanted) {
  const bytes = await library.evaluate(async (address) => {
    const blob = await (await fetch(address)).blob()
    return new Promise((done) => { const reader = new FileReader(); reader.onload = () => done(reader.result.split(',')[1]); reader.readAsDataURL(blob) })
  }, item.media)
  const path = join(tmpdir(), `crumbs-check-${item.id}`)
  await writeFile(path, Buffer.from(bytes, 'base64'))
  try {
    const { streams } = read(['-count_packets', '-show_entries', 'stream=codec_type,width,height,duration,nb_read_packets', path])
    const video = streams.find(({ codec_type }) => codec_type === 'video')
    const sound = streams.find(({ codec_type }) => codec_type === 'audio')
    assert.deepEqual([video.width, video.height, Number(video.nb_read_packets)], [wanted.width, wanted.height, wanted.seconds * FRAMES_A_SECOND])
    assert.ok(Math.abs(Number(sound.duration) - wanted.seconds) < 0.1, `sound of ${sound.duration} s`)
    assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'null', '-']).stderr.toString(), '')
  } finally {
    await rm(path, { force: true })
  }
  const played = await library.evaluate(async (address) => {
    const video = document.createElement('video')
    video.muted = true
    video.src = address
    document.body.append(video)
    try {
      await video.play()
      video.currentTime = video.duration - 1
      await new Promise((done, fail) => { video.addEventListener('ended', done, { once: true }); setTimeout(() => fail(new Error('It does not play to its end.')), 8000) })
      return { width: video.videoWidth, height: video.videoHeight, duration: video.duration }
    } finally {
      video.remove()
    }
  }, item.media)
  assert.deepEqual([played.width, played.height], [wanted.width, wanted.height])
  assert.ok(Math.abs(played.duration - wanted.seconds) < 0.2)
}

export async function checkOriginals({ step, origin, site, library, open, pressMark, savedAfter, countOf, newestIs, dock, said, stop, until, incoming, desktop, openOverlay, closeNote }) {
  const expectWords = async (words) => { if (said) assert.match(await said(), words) }
  const full = { width: 1280, height: 720, seconds: 12 }
  const save = async (name, selector = '#film') => {
    await open(`${origin}/originals/${name}.html`)
    await sleep(500)
    const before = await countOf()
    await pressMark(selector)
    return savedAfter(before)
  }
  const saves = (words, name, wanted = full, selector) => step(words, async () => {
    const item = await save(name, selector)
    assert.deepEqual([item.type, item.mime, item.url], ['video', 'video/mp4', `${origin}/originals/${name}.html`])
    await expectWords(/^Saved the original video/)
    assert.equal(site.faultsLeft(), 0)
    await checkFile(library, item, wanted)
    await sleep(4500)
  })
  await saves('a video with two files is saved in its larger one', 'two-sizes')
  await saves('a stream in ts pieces becomes one whole file', 'hls-ts')
  await saves('a stream with its sound apart is joined in its best quality', 'hls-parts')
  await saves('a stream with an ordinary key is joined', 'hls-aes')
  await saves('a stream in byte ranges, named by its page, is joined', 'hls-bytes')
  await saves('a dash stream with its sound apart is joined in its best quality', 'dash')
  await saves('a player inside a component of the page is reached', 'hidden', full, '#film video')
  await saves('the second of two players gives its own video', 'two', { ...full, seconds: 9 }, '#second')
  await saves('the first of two players gives its own video', 'two')
  await saves('a stream of two parts keeps both', 'joined', { ...full, seconds: 21 })
  await saves('a stream for members is saved with the session of the person', 'member')
  site.failOnce('ts/list2.ts')
  await saves('a piece that fails twice is asked for again', 'hls-ts')

  if (stop) await step('a save that takes long shows how far it is, and can be stopped', async () => {
    await open(`${origin}/originals/slow.html`)
    await sleep(500)
    const before = await countOf()
    await pressMark('#film')
    await until('progress', async () => /^Saving the original, [1-9]\d?%$/.test(await said()))
    await stop()
    await until('stopped', async () => (await said()) === 'Stopped. Nothing was saved.')
    await sleep(3000)
    assert.equal(await countOf(), before)
    assert.deepEqual(await incoming(), [])
  })

  site.fallSilentOnce('ts/list3.ts')
  await saves('a piece that stops halfway is asked for again', 'hls-ts')

  await step('a picture is saved in its largest version, and never as another one', async () => {
    await open(`${origin}/originals/pictures.html`)
    await sleep(500)
    const full = 'photo.png'
    const small = 'photo-400x250.png'
    const wanted = { srcset: full, source: full, resized: full, cropped: full, swapped: small, linked: full, mislinked: small, lazy: full, moving: 'moving.gif' }
    for (const [name, file] of Object.entries(wanted)) {
      const before = await countOf()
      await pressMark(`#${name}`)
      const item = await savedAfter(before)
      const bytes = await library.evaluate(async (address) => [...new Uint8Array(await (await fetch(address)).arrayBuffer())], item.image)
      assert.ok(Buffer.from(bytes).equals(await readFile(join(site.dir, file))), `${name} is not ${file}: ${item.width} × ${item.height}`)
      await sleep(4500)
    }
    const before = await countOf()
    await pressMark('#drawing')
    const drawing = await savedAfter(before)
    assert.deepEqual([drawing.type, drawing.mime, drawing.fileName], ['file', 'image/svg+xml', 'drawing.svg'])
    await sleep(4500)
  })

  await step('sound that a page plays by script is saved as its file, and recorded when it could be another', async () => {
    const take = async (name) => {
      await open(`${origin}/originals/${name}.html`)
      await sleep(2500)
      const before = await countOf()
      await openOverlay()
      desktop.input('key', 'a')
      return before
    }
    const file = await savedAfter(await take('sound'))
    assert.deepEqual([file.type, file.mime, file.sizeBytes, file.url], ['sound', 'audio/mpeg', (await stat(join(site.dir, 'whole.mp3'))).size, `${origin}/originals/sound.html`])
    await closeNote()
    const before = await take('sounds')
    await sleep(3000)
    await dock.stopRecording()
    const recorded = await savedAfter(before)
    assert.deepEqual([recorded.type, recorded.mime], ['sound', 'audio/webm'])
    await closeNote()
    await open(`${origin}/originals/pictures.html`)
  })

  await step('two players that can not be told apart are recorded, not guessed', async () => {
    const item = await save('twins')
    assert.ok(item.durationMs > 8000 && item.durationMs < 10_500, String(item.durationMs))
    assert.ok(Math.abs(item.width - 480) <= 2, String(item.width))
    await expectWords(/^Recorded the video as it played/)
    await sleep(6500)
  })

  await step('a live stream is recorded and a protected one keeps its link', async () => {
    await open(`${origin}/originals/live.html`)
    await sleep(500)
    const before = await countOf()
    await pressMark('#film')
    await sleep(5000)
    await dock.stopRecording()
    const live = await savedAfter(before)
    await expectWords(/^This video is live/)
    assert.ok(live.durationMs > 1500 && live.durationMs < 9000, String(live.durationMs))
    await sleep(6500)
    const locked = await save('locked')
    assert.deepEqual([locked.type, locked.media], ['link', ''])
    await newestIs(locked.id)
    await sleep(5500)
  })
}
