import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { _electron } from 'playwright'
import { openAgent } from './agent-client.mjs'
import { openPrivateDesktop } from './private-desktop.mjs'

const shots = join(import.meta.dirname, 'shots', 'hide')
await mkdir(shots, { recursive: true })
const place = await mkdtemp(join(tmpdir(), 'crumbs-hide-'))
const userData = join(place, 'data')
const packaged = process.env.CRUMBS_APP
const appDir = join(import.meta.dirname, '..')
const desktop = process.platform === 'linux' ? await openPrivateDesktop() : null
const env = { ...(desktop ? { ...desktop.env, HOME: join(desktop.env.XDG_CONFIG_HOME, '..') } : process.env), CRUMBS_USER_DATA: userData, CRUMBS_SCREENSHOTS: join(place, 'Screenshots') }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SECRET = /zebrafish/i
const SECRET_COLOR = /#f[0-9a-f]0[0-9a-f]f[0-9a-f]/i
const CODE = { name: 'Zebrafish card', html: '<b>zebrafish 4200</b>', css: '.zebrafish { color: #ff00ff }', svg: '', fonts: [{ family: 'Zebrafish Sans', weight: '400', sizePx: 12 }], spacing: [] }
const errors = []
const only = process.argv[2]

const until = async (what, check) => {
  for (let tries = 0; tries < 200; tries++) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`Timed out: ${what}`)
}

let app
let library
const step = async (name, run) => {
  if (only && !name.includes(only)) return
  const started = performance.now()
  await run().catch(async (error) => {
    await library.screenshot({ path: join(shots, 'failed.png') }).catch(() => {})
    throw error
  })
  console.log(`ok  ${name} (${Math.round(performance.now() - started)} ms)`)
}

const showsSecret = (picture) => library.evaluate(async (from) => {
  const bitmap = await createImageBitmap(typeof from === 'string' ? await (await fetch(from)).blob() : new Blob([new Uint8Array(from)]))
  const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
  pen.drawImage(bitmap, 0, 0)
  const { data } = pen.getImageData(0, 0, bitmap.width, bitmap.height)
  for (let at = 0; at < data.length; at += 4) if (data[at] - data[at + 1] > 60 && data[at + 2] - data[at + 1] > 60) return true
  return false
}, typeof picture === 'string' ? picture : [...picture])

const asked = []
let slow = null
const ai = createServer(async (request, response) => {
  const pieces = []
  for await (const piece of request) pieces.push(piece)
  const text = Buffer.concat(pieces).toString()
  const pictures = [...text.matchAll(/data:image\/[a-z]+;base64,([A-Za-z0-9+/=]+)/g)].map(([, data]) => Buffer.from(data, 'base64'))
  const seen = []
  for (const picture of pictures) seen.push(await showsSecret(picture).catch(() => false))
  asked.push({ path: request.url, words: text.replace(/base64,[A-Za-z0-9+/=]+/g, ''), showsSecret: seen.some(Boolean) })
  if (slow) await slow.promise
  const json = (body) => response.setHeader('content-type', 'application/json').end(JSON.stringify(body))
  if (request.url.endsWith('/embeddings')) return json({ data: [{ embedding: [1, 0, 0] }] })
  if (!text.includes('"stream":true')) {
    const told = seen.some(Boolean)
      ? { title: 'Zebrafish invoice', summary: 'A zebrafish on a magenta field.', tags: ['zebrafish', 'magenta'], readable_text: 'ZEBRAFISH 4200' }
      : { title: 'Order page', summary: 'A page of orders.', tags: ['orders'], readable_text: 'Orders' }
    return json({ choices: [{ message: { content: JSON.stringify(told) } }] })
  }
  response.setHeader('content-type', 'text/event-stream')
  response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: seen.some(Boolean) ? 'It says zebrafish.' : 'It is a page of orders.' } }] })}\n\n`)
  response.end('data: [DONE]\n\n')
})
await new Promise((done) => ai.listen(0, '127.0.0.1', done))

const launch = async () => {
  const args = process.platform === 'linux' ? ['--disable-gpu', '--password-store=basic', ...(process.env.CRUMBS_NO_SANDBOX ? ['--no-sandbox'] : [])] : []
  const options = { ...(packaged ? { executablePath: packaged, args } : { args: [...args, appDir] }), env, timeout: 60_000 }
  app = await _electron.launch(options).catch(() => _electron.launch(options))
  library = await until('library window', () => app.windows().find((window) => window.url().includes('library.html')))
  library.on('pageerror', (error) => errors.push(error.message))
  library.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  await app.evaluate(({ BrowserWindow, dialog, shell }, exported) => {
    globalThis.given = {}
    shell.openPath = async (path) => { given.opened = path; return '' }
    shell.showItemInFolder = (path) => { given.shown = path }
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: exported })
    for (const window of BrowserWindow.getAllWindows()) window.webContents.startDrag = ({ file }) => { given.dragged = file }
  }, join(place, 'board.png'))
}

const get = (id) => library.evaluate((wanted) => window.crumbs.get(wanted), id)
const settled = (id) => until('AI to finish', async () => {
  const item = await get(id)
  return item.ai !== 'pending' && item
})
const drawPage = (extra = {}) => library.evaluate(async (more) => {
  const canvas = new OffscreenCanvas(900, 600)
  const pen = canvas.getContext('2d')
  pen.fillStyle = '#f6f7f9'
  pen.fillRect(0, 0, 900, 600)
  pen.fillStyle = '#27303a'
  for (let row = 0; row < 5; row++) pen.fillRect(60, 60 + row * 40, 400 + row * 30, 14)
  pen.fillStyle = '#ff00ff'
  pen.fillRect(300, 330, 330, 150)
  pen.fillStyle = '#ffffff'
  pen.font = '700 44px sans-serif'
  pen.fillText('ZEBRAFISH', 330, 420)
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: more.type ?? 'image/png' })).arrayBuffer())
  if (more.addTo) return window.crumbs.addPages(more.addTo, [bytes])
  return window.crumbs.save({ kind: more.component ? 'component' : 'image', bytes, component: more.component, title: more.title, pageUrl: more.pageUrl, isPrivate: more.isPrivate })
}, extra)
const emptyLibrary = () => library.evaluate(async () => {
  for (const { id } of await window.crumbs.boards()) await window.crumbs.deleteBoardKeepingItems(id)
  await window.crumbs.moveToBin((await window.crumbs.query({ limit: 500 })).items.map(({ id }) => id))
  await window.crumbs.emptyBin()
})
const saveColour = (title) => library.evaluate((name) => window.crumbs.save({ kind: 'colour', colors: ['#8fb7a3'], title: name }), title)
const editor = () => library.getByRole('region', { name: 'Mark up' })
const tool = (name) => editor().getByRole('button', { name, exact: true })
const isClosed = () => library.locator('section[aria-label="Mark up"]').waitFor({ state: 'detached' })
const openMarkup = async (id) => {
  await library.evaluate((wanted) => { location.hash = `#/?item=${wanted}` }, id)
  await library.getByRole('dialog').getByRole('button', { name: 'Mark up' }).waitFor()
  await library.keyboard.press('m')
  await tool('Done').waitFor()
}
const drag = async (from, to) => {
  let last = ''
  const box = await until('the picture at rest', async () => {
    const now = await editor().getByRole('application', { name: 'Picture' }).locator('img').boundingBox()
    const isAtRest = JSON.stringify(now) === last
    last = JSON.stringify(now)
    return isAtRest && now
  })
  const at = ([across, down]) => [box.x + box.width * across, box.y + box.height * down]
  await library.mouse.move(...at(from))
  await library.mouse.down()
  await library.mouse.move(...at(to), { steps: 8 })
  await library.mouse.up()
}
const resize = (wide, high) => app.evaluate(({ BrowserWindow }, [width, height]) => {
  const window = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().includes('library.html'))
  window.setMinimumSize(400, 400)
  window.setContentSize(width, height)
}, [wide, high])
const coverSecret = async () => {
  await library.keyboard.press('x')
  await drag([0.32, 0.53], [0.715, 0.82])
}
const done = async () => {
  await tool('Done').click()
  await isClosed()
}
const copied = () => app.evaluate(async ({ clipboard }) => {
  const [held] = await clipboard.read()
  return held?.types.includes('image/png') ? [...new Uint8Array(await (await held.getType('image/png')).arrayBuffer())] : null
})

const connectAgent = () => openAgent(userData, env)

async function askAsExtension(question) {
  const { socket: path } = JSON.parse(await readFile(join(userData, 'bridge', 'place.json'), 'utf8'))
  const socket = connect(path)
  const send = (message) => {
    const body = Buffer.from(JSON.stringify(message))
    const length = Buffer.alloc(4)
    length.writeUInt32LE(body.length)
    socket.write(Buffer.concat([length, body]))
  }
  let held = Buffer.alloc(0)
  const answers = new Map()
  socket.on('data', (bytes) => {
    held = Buffer.concat([held, bytes])
    while (held.length >= 4 && held.length >= 4 + held.readUInt32LE()) {
      const end = 4 + held.readUInt32LE()
      const message = JSON.parse(held.subarray(4, end))
      if ('ok' in message) answers.set(message.id, message.value)
      held = held.subarray(end)
    }
  })
  send({ id: 1, ask: 'hello', with: { role: 'extension', browser: 'Test', canReadPages: false } })
  await until('the extension let in', () => answers.has(1))
  send({ id: 2, ask: question })
  await until('the answer', () => answers.has(2))
  socket.end()
  return answers.get(2)
}

async function everyWayOut(id, page = 0) {
  const ways = {}
  const item = await get(id)
  const shown = page ? item.pages[page - 1] : item
  ways['the library'] = { words: page ? '' : JSON.stringify(item), pictures: [shown.image, shown.thumb] }
  await library.evaluate(([wanted, at]) => window.crumbs.copyItem(wanted, at), [id, page])
  ways['a copy'] = { pictures: [await copied()] }
  await library.evaluate(([wanted, at]) => window.crumbs.startDrag(wanted, at), [id, page])
  await library.evaluate(([wanted, at]) => window.crumbs.openFile(wanted, at), [id, page])
  await library.evaluate(([wanted, at]) => window.crumbs.showInFolder(wanted, at), [id, page])
  const given = await app.evaluate(() => globalThis.given)
  for (const way of ['dragged', 'opened', 'shown']) ways[way] = { words: given[way], pictures: [await readFile(given[way])] }

  const board = (await library.evaluate(() => window.crumbs.boards())).find(({ name }) => name === 'Work') ?? await library.evaluate((wanted) => window.crumbs.createBoard('Work', [wanted]), id)
  if (!page) {
    ways['a board'] = { pictures: board.covers ?? [] }
    await library.evaluate((wanted) => { location.hash = `#/board/${wanted}` }, board.id)
    await rm(join(place, 'board.png'), { force: true })
    const exporting = library.getByRole('button', { name: 'Export picture' })
    await until('the board', async () => await exporting.isVisible() && await exporting.isEnabled())
    await sleep(500)
    await exporting.click()
    await until('the board picture', () => existsSync(join(place, 'board.png')))
    await sleep(200)
    ways['a board picture'] = { pictures: [await readFile(join(place, 'board.png'))] }
  }

  await library.evaluate((wanted) => window.crumbs.sendToAgent('copy', [wanted]), id)
  const prompt = await app.evaluate(({ clipboard }) => clipboard.readText())
  const folder = prompt.match(/Read (.+)[/\\]crumbs\.md/)[1]
  const names = (await readdir(folder)).sort()
  const files = await Promise.all(names.filter((name) => !name.endsWith('.png')).map((name) => readFile(join(folder, name), 'utf8')))
  const sentPictures = await Promise.all(names.filter((name) => name.endsWith('.png')).map((name) => readFile(join(folder, name))))
  ways['Send to agent'] = { words: page ? '' : [names, ...files].join('\n'), pictures: [sentPictures[page]] }

  if (!page) {
    const agent = connectAgent()
    await agent.start()
    const got = await agent.call('get', { id, original: true })
    ways['an agent, get'] = got
    ways['an agent, original'] = { words: JSON.parse(got.words).file, pictures: [await readFile(JSON.parse(got.words).file)] }
    ways['an agent, find'] = await agent.call('find', { query: 'page' })
    ways['an agent, style'] = await agent.call('describe_style', { board: 'Work' })
    agent.stop()

    asked.length = 0
    const chat = await library.evaluate((wanted) => window.crumbs.sendToChat({ text: 'What does this say?', itemIds: [wanted] }), id)
    await until('the chat answer', async () => (await library.evaluate((wanted) => window.crumbs.chat(wanted), chat.id)).messages.at(-1).state === 'done')
    ways['chat'] = { words: asked.map(({ words }) => words).join('\n'), isShown: asked.some((request) => request.showsSecret) }
    if (desktop) ways['the browser extension'] = { pictures: [Buffer.from((await askAsExtension('boards')).find(({ name }) => name === 'Work').cover.split(',')[1], 'base64')] }
  }

  const found = {}
  for (const [way, { words = '', pictures = [], isShown = false }] of Object.entries(ways)) {
    const shows = [isShown]
    for (const picture of pictures) shows.push(await showsSecret(picture))
    found[way] = { word: SECRET.test(words), colour: SECRET_COLOR.test(words), picture: shows.some(Boolean) }
  }
  return found
}

const hasWords = ['the library', 'Send to agent', 'an agent, get', 'an agent, find', 'an agent, style', 'chat']
function assertShown(found, tellsWords = true) {
  for (const [way, { word, picture }] of Object.entries(found)) {
    if (way !== 'an agent, find') assert.ok(picture, `${way} shows the picture before hiding`)
    if (tellsWords && hasWords.includes(way)) assert.ok(word, `${way} tells the word before hiding`)
  }
}
function assertHidden(found, when) {
  for (const [way, shows] of Object.entries(found)) assert.deepEqual(shows, { word: false, colour: false, picture: false }, `${way}, ${when}`)
}

try {
  await launch()
  const address = `http://127.0.0.1:${ai.address().port}/v1`
  await library.evaluate((aiBaseUrl) => window.crumbs.updateSettings({
    hasFinishedSetup: true, agentAccess: 'organise', aiEnabled: true, aiProvider: 'other', aiBaseUrl, aiModel: 'stand-in', embedModel: 'stand-in-embed', playsSound: false
  }), address)
  if (desktop) await library.evaluate(() => window.crumbs.setExtensionOn(true))
  await library.reload()
  let card

  await step('every way out shows a page part before its secret is hidden', async () => {
    card = (await drawPage({ component: CODE })).id
    await settled(card)
    const before = await everyWayOut(card)
    console.log(`    ${Object.keys(before).length} ways out: ${Object.keys(before).join(', ')}`)
    assertShown(before)
  })

  await step('hiding says once that the original stays, and covers exactly what was drawn', async () => {
    await openMarkup(card)
    await coverSecret()
    await library.getByText('Crumbs keeps the original on this computer').waitFor()
    for (const name of ['Red', 'Yellow', 'Blue', 'Black']) assert.equal(await tool(name).isDisabled(), true, name)
    await sleep(400)
    await library.screenshot({ path: join(shots, 'hiding.png') })
    await library.evaluate(() => {
      window.saidUnfinished = false
      new MutationObserver(() => { window.saidUnfinished ||= document.body.innerText.includes('You did not finish marking this up') }).observe(document.body, { childList: true, subtree: true })
    })
    await done()
    await library.getByText('Hidden from now on').waitFor()
    const { image, width, height } = await get(card)
    const { isBlack, isAround } = await library.evaluate(async (from) => {
      const { marks } = await window.crumbs.markup(from.id, 0)
      const { x, y, width: across, height: down } = marks[0].area
      const pen = new OffscreenCanvas(from.width, from.height).getContext('2d')
      pen.drawImage(await createImageBitmap(await (await fetch(from.image)).blob()), 0, 0)
      const inside = pen.getImageData(x, y, across, down).data
      const edge = pen.getImageData(x - 1, y, 1, down).data
      return { isBlack: inside.every((value, at) => value === (at % 4 === 3 ? 255 : 0)), isAround: edge.every((value) => value > 200) }
    }, { id: card, image, width, height })
    assert.deepEqual([isBlack, isAround], [true, true])
    await sleep(500)
    assert.equal(await library.evaluate(() => window.saidUnfinished), false, 'a finished picture is never called unfinished')
  })

  await step('no way out shows it afterwards, not even after a restart', async () => {
    assert.equal(existsSync(join(userData, 'opened', card)), false, 'the opened copy is gone')
    assert.equal(existsSync(join(userData, 'agent-originals', card)), false, 'the copy for agents is gone')
    await settled(card)
    assertHidden(await everyWayOut(card), 'after hiding')
    await app.close()
    await launch()
    assertHidden(await everyWayOut(card), 'after a restart')
    await library.evaluate((id) => { location.hash = `#/?item=${id}` }, card)
    await library.getByText('The code is off while part of the picture is hidden.').waitFor()
    await sleep(300)
    await library.screenshot({ path: join(shots, 'item.png') })
  })

  await step('a second page is covered on its own', async () => {
    const { id } = await drawPage({ title: 'Two pages' })
    await drawPage({ addTo: id })
    await settled(id)
    assertShown(await everyWayOut(id, 1), false)
    await openMarkup(id)
    await editor().getByRole('button', { name: 'Page 2' }).click()
    await editor().locator('[aria-label="Page 2"][aria-pressed="true"]').waitFor()
    await coverSecret()
    await done()
    assertHidden(await everyWayOut(id, 1), 'on the second page')
    assert.equal(await showsSecret((await get(id)).image), true, 'the first page stays as it is')
  })

  await step('the block stays black in a JPEG with other marks over it', async () => {
    const { id } = await drawPage({ title: 'Photo', type: 'image/jpeg' })
    await openMarkup(id)
    await coverSecret()
    await library.keyboard.press('a')
    await drag([0.1, 0.1], [0.5, 0.7])
    await done()
    const { image } = await get(id)
    assert.equal(await library.evaluate(async (from) => (await fetch(from)).headers.get('content-type'), image), 'image/jpeg')
    const corner = await library.evaluate(async (from) => {
      const pen = new OffscreenCanvas(900, 600).getContext('2d')
      pen.drawImage(await createImageBitmap(await (await fetch(from)).blob()), 0, 0)
      return [[620, 340], [430, 400]].map(([x, y]) => [...pen.getImageData(x, y, 1, 1).data].slice(0, 3))
    }, image)
    assert.ok(corner[0].every((value) => value < 12), corner.join(' '))
  })

  await step('a picture that is not really black where it should be is refused', async () => {
    const { id, image } = await drawPage({ title: 'Not painted' })
    const problem = (fill) => library.evaluate(async ([wanted, from, color]) => {
      const pen = new OffscreenCanvas(900, 600).getContext('2d')
      pen.drawImage(await createImageBitmap(await (await fetch(from)).blob()), 0, 0)
      pen.fillStyle = color
      pen.fillRect(300, 330, 330, 149)
      const picture = new Uint8Array(await (await pen.canvas.convertToBlob()).arrayBuffer())
      const area = { x: 300, y: 330, width: 330, height: 150 }
      return window.crumbs.saveMarkup(wanted, 0, { revision: 0, picture, marks: [{ id: 'h', color: 'black', kind: 'hide', area }] }).then(() => '', (error) => error.message)
    }, [id, image, fill])
    assert.match(await problem('#000000'), /could not be covered/, 'one line of pixels is open')
    assert.match(await problem('rgba(0, 0, 0, 0.9)'), /could not be covered/, 'the block is see-through')
    assert.equal((await get(id)).image, image)
  })

  await step('the copy that is still on the clipboard is covered too, and another copy is left alone', async () => {
    const { id } = await drawPage({ title: 'Copied before' })
    await library.evaluate((wanted) => window.crumbs.copyItem(wanted), id)
    assert.equal(await showsSecret(await copied()), true)
    await openMarkup(id)
    await coverSecret()
    await done()
    assert.equal(await showsSecret(await copied()), false)
    await app.evaluate(({ clipboard }) => clipboard.writeText('mine'))
    await openMarkup(id)
    await library.keyboard.press('x')
    await drag([0.05, 0.05], [0.2, 0.2])
    await done()
    assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), 'mine')
  })

  await step('a part of a very large picture is covered in good time', async () => {
    const id = await library.evaluate(async () => {
      const canvas = new OffscreenCanvas(10_000, 10_000)
      const pen = canvas.getContext('2d')
      pen.fillStyle = '#ff00ff'
      pen.fillRect(0, 0, 10_000, 10_000)
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
      return (await window.crumbs.save({ kind: 'image', title: 'Huge', bytes })).id
    })
    await openMarkup(id)
    await library.keyboard.press('x')
    await drag([0.02, 0.02], [0.97, 0.97])
    const started = performance.now()
    await done()
    const took = Math.round(performance.now() - started)
    console.log(`    saved in ${took} ms`)
    assert.ok(took < 20_000, `${took}`)
    assert.equal((await settled(id)).hidesPart, true)
  })

  await step('a slow AI answer about the open picture changes nothing', async () => {
    slow = Promise.withResolvers()
    asked.length = 0
    const { id } = await drawPage()
    await until('AI asked', () => asked.length === 1 && asked[0].showsSecret)
    await openMarkup(id)
    await coverSecret()
    await done()
    slow.resolve()
    slow = null
    const item = await settled(id)
    assert.equal(item.title, 'Order page')
    assert.doesNotMatch(JSON.stringify(item), SECRET)
    assert.ok(asked.slice(1).every((request) => !request.showsSecret && !SECRET.test(request.words)), JSON.stringify(asked.map(({ showsSecret: shows }) => shows)))
  })

  await step('a crash while marking up keeps the picture from AI until the person decides', async () => {
    slow = Promise.withResolvers()
    const { id } = await drawPage()
    await openMarkup(id)
    await coverSecret()
    await until('the hold stored', async () => (await get(id)).isBeingMarked)
    const running = app.process()
    const gone = new Promise((exited) => running.once('exit', exited))
    running.kill('SIGKILL')
    await gone
    slow.resolve()
    slow = null
    asked.length = 0
    await launch()
    await sleep(2500)
    assert.deepEqual(asked.filter((request) => request.showsSecret), [])
    await library.evaluate((wanted) => { location.hash = `#/?item=${wanted}` }, id)
    await library.getByText('You did not finish marking this up').waitFor()
    await library.screenshot({ path: join(shots, 'unfinished.png') })
    await library.getByRole('button', { name: 'Finish marking up' }).click()
    await tool('Done').waitFor()
    await coverSecret()
    await done()
    assert.equal((await settled(id)).title, 'Order page')
    assert.deepEqual(asked.filter((request) => request.showsSecret), [])
  })

  const permission = await library.evaluate(() => window.crumbs.screenPermission())
  const canCapture = ['granted', 'not-needed'].includes(permission)
  if (canCapture) await step('a capture of several pictures waits for its marks before AI sees it', async () => {
    await app.evaluate(async ({ BrowserWindow }, file) => {
      const window = new BrowserWindow({ x: 120, y: 60, width: 1000, height: 700, frame: false, title: 'Crumbs test page', webPreferences: { partition: 'another-app', backgroundThrottling: false } })
      await window.loadFile(file)
      window.show()
    }, join(import.meta.dirname, 'page.html'))
    const libraryWindow = (does) => app.evaluate(({ BrowserWindow }, act) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html'))[act](), does)
    await libraryWindow('hide')
    const surface = (part) => until(part, () => app.windows().find((window) => window.url().includes(part)))
    asked.length = 0
    for (const pages of [1, 2]) {
      await (await surface('#button')).evaluate(() => window.crumbs.capture.open())
      const overlay = await surface('#overlay')
      await overlay.locator('.bar').waitFor()
      await sleep(500)
      if (desktop) {
        desktop.input('mousemove', 280, 180 + pages)
        await sleep(300)
        desktop.input('keydown', 'shift', 'click', '1', 'keyup', 'shift')
      } else {
        await overlay.mouse.move(280, 180 + pages)
        await sleep(300)
        await overlay.keyboard.down('Shift')
        await overlay.mouse.click(280, 180 + pages)
        await overlay.keyboard.up('Shift')
      }
      const dock = await surface('#dock')
      await until(`${pages} pictures waiting`, async () => (await dock.locator('.pages .thumb').count()) === pages)
    }
    const dock = await surface('#dock')
    await dock.getByRole('button', { name: 'Done' }).click()
    await dock.getByRole('button', { name: 'Mark up', exact: true }).waitFor()
    await sleep(1500)
    assert.deepEqual(asked, [], 'nothing is sent while pictures are added')
    await dock.keyboard.press(`${MOD}+Enter`)
    await tool('Done').waitFor()
    await sleep(1500)
    assert.deepEqual(asked, [], 'nothing is sent while it is marked up')
    await library.keyboard.press('x')
    await drag([0.3, 0.3], [0.7, 0.7])
    await done()
    const { items } = await library.evaluate(() => window.crumbs.query({ limit: 1 }))
    assert.deepEqual([items[0].pages.length, items[0].hidesPart], [1, true])
    await settled(items[0].id)
    assert.ok(asked.length > 0)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('page.html')).close())
  })
  else console.log('--  a capture of several pictures (no screen permission)')

  await step('a crash with a block drawn on a picture AI had read keeps it from agents and chat', async () => {
    const { id } = await drawPage()
    assert.match((await settled(id)).title, SECRET)
    await openMarkup(id)
    await coverSecret()
    await until('the hold stored', async () => (await get(id)).isBeingMarked)
    const running = app.process()
    const gone = new Promise((exited) => running.once('exit', exited))
    running.kill('SIGKILL')
    await gone
    await launch()
    asked.length = 0
    const agent = connectAgent()
    await agent.start()
    const got = await agent.call('get', { id, original: true })
    assert.deepEqual([got.words, got.pictures], ['There is no item with this id.', []])
    assert.ok(!(await agent.call('find', { query: 'zebrafish' })).words.includes(id))
    agent.stop()
    await assert.rejects(library.evaluate((wanted) => window.crumbs.sendToChat({ text: 'What is this?', itemIds: [wanted] }), id), /Finish that first/)
    assert.deepEqual(asked.filter(({ path }) => !path.endsWith('/embeddings')), [])
    await openMarkup(id)
    await coverSecret()
    await done()
    assert.equal((await settled(id)).title, 'Order page')
  })

  await step('in a small window the notices cover nothing, and name the words that are still shared', async () => {
    const { id } = await drawPage()
    await drawPage({ addTo: id })
    await settled(id)
    const agent = connectAgent()
    await agent.start()
    await agent.call('edit_items', { ids: [id], note: 'The card says zebrafish', add_tags: ['zebrafish card'] })
    await agent.call('add_to_group', { kind: 'board', name: 'Zebrafish things', ids: [id], create: true })
    agent.stop()
    await library.evaluate(async (wanted) => {
      localStorage.removeItem('hide-notice')
      await window.crumbs.createBoard('Desk of Zebrafish', [wanted])
      const { tags } = await window.crumbs.get(wanted)
      await window.crumbs.update(wanted, { title: 'Letter from Bo', tags: [...tags, 'work'] })
    }, id)
    await resize(1000, 700)
    await openMarkup(id)
    await coverSecret()
    await library.getByText('Crumbs keeps the original on this computer').waitFor()
    await sleep(300)
    await library.screenshot({ path: join(shots, 'small-first.png') })
    await editor().getByRole('button', { name: 'Page 2' }).click({ timeout: 3000 })
    await editor().locator('[aria-label="Page 2"][aria-pressed="true"]').waitFor()
    await coverSecret()
    await done()
    const view = library.getByRole('dialog')
    await view.getByText('These words are still shared').waitFor()
    await sleep(300)
    await library.screenshot({ path: join(shots, 'small-notice.png') })
    await view.getByRole('button', { name: 'Page 1' }).click({ timeout: 3000 })
    await view.getByRole('button', { name: 'Page 2' }).click({ timeout: 3000 })
    const status = view.getByRole('status').filter({ hasText: 'hidden from now on' })
    assert.deepEqual(await status.getByRole('button').allTextContents(), ['Title “Letter from Bo”', 'Tags “work”', 'Board “Desk of Zebrafish”', 'Put back', 'OK'])
    const note = view.getByRole('textbox', { name: 'Note' })
    assert.equal(await note.inputValue(), '', 'the note of the agent is gone from the field too')
    await note.fill('Mine')
    await until('the note kept', async () => (await get(id)).note === 'Mine')
    await status.getByRole('button', { name: 'Your note' }).click()
    assert.equal(await note.evaluate((field) => field === document.activeElement), true)
    await status.getByRole('button', { name: 'Tags “work”' }).click()
    assert.equal(await view.getByRole('textbox', { name: 'Add tag' }).evaluate((field) => field === document.activeElement), true)
    await status.getByRole('button', { name: 'Title “Letter from Bo”' }).click()
    await library.keyboard.press(`${MOD}+a`)
    await library.keyboard.type('Letter')
    await library.keyboard.press('Enter')
    await status.getByRole('button', { name: 'Title “Letter”' }).waitFor()
    await status.getByRole('button', { name: 'Board “Desk of Zebrafish”' }).click()
    await library.getByRole('button', { name: 'Export picture' }).waitFor()
    assert.ok((await library.evaluate(() => window.crumbs.boards())).some(({ name, count }) => name === 'Board' && count === 1))
    await library.evaluate((wanted) => { location.hash = `#/?item=${wanted}` }, id)
    await status.getByRole('button', { name: 'OK' }).click()
    await status.waitFor({ state: 'detached' })
    assert.equal((await get(id)).hideNotice, null)
    await resize(1280, 820)
  })

  await step('words of two writers are taken off, and come back when the person wants them', async () => {
    const { id } = await drawPage()
    await settled(id)
    await library.evaluate((wanted) => window.crumbs.update(wanted, { title: 'Kitchen idea' }), id)
    const agent = connectAgent()
    await agent.start()
    const note = 'The card says zebrafish.'
    await agent.call('edit_items', { ids: [id], title: 'Kitchen zebrafish idea', note })
    await library.evaluate(([wanted, text]) => window.crumbs.update(wanted, { note: text }), [id, `${note}\nCall Bo about the kitchen on Monday, and ask for the lamp.`])
    await openMarkup(id)
    await coverSecret()
    await done()
    const notice = () => library.getByRole('dialog').getByRole('status').filter({ hasText: 'hidden from now on' })
    await notice().getByText('Kitchen zebrafish idea').waitFor()
    await library.screenshot({ path: join(shots, 'taken.png') })
    assert.doesNotMatch((await agent.call('get', { id })).words, /zebrafish|kitchen/i)
    await app.close()
    await launch()
    await library.evaluate((wanted) => { location.hash = `#/?item=${wanted}` }, id)
    await notice().getByRole('button', { name: 'Put back title Kitchen zebrafish idea' }).click()
    await until('the title back', async () => (await get(id)).title === 'Kitchen zebrafish idea')
    await notice().getByRole('button', { name: 'Title “Kitchen zebrafish idea”' }).waitFor()
    await notice().getByRole('button', { name: 'OK' }).click()
    await notice().waitFor({ state: 'detached' })
    assert.deepEqual([(await get(id)).note, (await get(id)).hideNotice], ['', null])
    agent.stop()
  })

  await step('the notice names comments, the link and words on other things, each on one line', async () => {
    const lamp = await drawPage({ title: 'Lamp' })
    const { id } = await drawPage({ pageUrl: 'https://example.com/zebrafish' })
    await settled(id)
    const agent = connectAgent()
    await agent.start()
    await agent.call('edit_items', { ids: [lamp.id], note: 'Goes with the zebrafish' })
    await openMarkup(id)
    await library.keyboard.press('c')
    const box = await editor().getByRole('application', { name: 'Picture' }).locator('img').boundingBox()
    await library.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.85)
    await library.keyboard.type('see zebrafish')
    await tool('Hide').click()
    await coverSecret()
    await done()
    const notice = library.getByRole('dialog').getByRole('status').filter({ hasText: 'hidden from now on' })
    await notice.getByRole('button', { name: 'Put back note on “Lamp” Goes with the zebrafish' }).waitFor()
    await library.screenshot({ path: join(shots, 'elsewhere.png') })
    assert.equal((await get(lamp.id)).note, '')
    assert.doesNotMatch((await agent.call('get', { id: lamp.id })).words, /goes with/i)
    await notice.getByRole('button', { name: 'Link “example.com/zebrafish”' }).click()
    assert.match(await library.evaluate(() => document.activeElement.textContent), /^Open/)
    await notice.getByRole('button', { name: 'Put back note on “Lamp”' }).click()
    await until('the note back', async () => (await get(lamp.id)).note === 'Goes with the zebrafish')
    await notice.getByRole('button', { name: /^Show \d+ more$/ }).click()
    await notice.getByRole('button', { name: 'Your words on “Lamp”' }).waitFor()
    await notice.getByRole('button', { name: 'Comment “see zebrafish”' }).click()
    await tool('Done').waitFor()
    await done()
    agent.stop()
  })

  await step('"Put back" is in sight beside long words and links, at every width', async () => {
    const long = 'Zebrafish'.repeat(12)
    const lamp = await drawPage({ title: `Ideas for the new kitchen and the hall that Bo likes, with ${long}` })
    const { id } = await drawPage({ pageUrl: `https://example.com/a-rather-long-address/with-parts/zebrafish/${long}?from=newsletter&page=2` })
    await settled(id)
    const agent = connectAgent()
    await agent.start()
    await agent.call('edit_items', { ids: [lamp.id], note: `Goes with the zebrafish https://example.com/${long}` })
    await agent.call('add_to_group', { kind: 'board', name: `Zebrafish ${long.slice(0, 80)}`, ids: [id], create: true })
    await agent.call('edit_items', { ids: [id], note: 'The card says zebrafish' })
    agent.stop()
    await library.evaluate(async ([wanted, words]) => {
      await window.crumbs.update(wanted, { note: `The card says zebrafish ${words}` })
      await window.crumbs.createBoard(`My own ${words}`.slice(0, 90), [wanted])
    }, [id, long])
    await openMarkup(id)
    await coverSecret()
    await done()
    const notice = library.getByRole('dialog').getByRole('status').filter({ hasText: 'hidden from now on' })
    await notice.getByRole('button', { name: /^Put back/ }).nth(2).waitFor()
    for (const width of [760, 860, 1000, 1440]) {
      await resize(width, 860)
      await until(`the window ${width} wide`, () => library.evaluate((wanted) => innerWidth === wanted, width))
      await sleep(300)
      await library.screenshot({ path: join(shots, `notice-${width}.png`) })
      const found = await notice.evaluate((box) => {
        const outer = box.getBoundingClientRect()
        const sideways = [box, ...box.querySelectorAll('div, ul, li, span')].filter((part) => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).display !== 'inline').map((part) => part.className)
        const buttons = [...box.querySelectorAll('button')].filter((button) => button.textContent === 'Put back').map((button) => {
          button.scrollIntoView({ block: 'nearest', inline: 'start' })
          const { left, right, top, height } = button.getBoundingClientRect()
          return left >= outer.left && right <= outer.right && right <= innerWidth && button.contains(document.elementFromPoint((left + right) / 2, top + height / 2))
        })
        return { sideways, buttons }
      })
      assert.deepEqual(found, { sideways: [], buttons: [true, true, true] }, `${width} wide`)
    }
    await resize(1280, 820)
    await notice.getByText('Crumbs can only look for words it read from the picture.').waitFor()
    await notice.getByRole('button', { name: 'OK' }).click()
    await notice.waitFor({ state: 'detached' })
  })

  await step('with a long list both "still shared" and "Put back" are in sight at once', async () => {
    await emptyLibrary()
    const { id } = await drawPage()
    await settled(id)
    const agent = connectAgent()
    await agent.start()
    for (let number = 1; number <= 8; number++) {
      const other = await saveColour(`Thing ${number}`)
      await agent.call('edit_items', { ids: [other.id], note: `Number ${number} goes with the zebrafish` })
      await library.evaluate(([wanted, name]) => window.crumbs.createBoard(name, [wanted]), [id, `Board of Bo ${number}`])
    }
    agent.stop()
    await openMarkup(id)
    await coverSecret()
    await done()
    const notice = library.getByRole('dialog').getByRole('status').filter({ hasText: 'hidden from now on' })
    await notice.getByRole('button', { name: /^Put back/ }).nth(7).waitFor()
    for (const [width, height] of [[1000, 860], [760, 860], [1440, 620]]) {
      await resize(width, height)
      await until(`the window ${width} wide`, () => library.evaluate((wanted) => innerWidth === wanted, width))
      await sleep(300)
      await library.screenshot({ path: join(shots, `long-${width}.png`) })
      const inSight = (part) => part.evaluate((node) => {
        const { left, top, width: wide, height: high } = node.getBoundingClientRect()
        const found = document.elementFromPoint(left + Math.min(wide / 2, 40), top + high / 2)
        return node === found || node.contains(found)
      })
      assert.deepEqual([await inSight(notice.getByText('These words are still shared')), await inSight(notice.getByRole('button', { name: /^Put back/ }).first())], [true, true], `${width} x ${height}`)
    }
    await resize(1280, 820)
    await notice.getByRole('button', { name: 'Show 5 more' }).click()
    await notice.getByRole('button', { name: 'Board “Board of Bo 8”' }).waitFor()
    await notice.getByRole('button', { name: 'OK' }).click()
    await notice.waitFor({ state: 'detached' })
  })

  await step('another thing shows the words taken off it, also when the hidden picture is deleted for good', async () => {
    await emptyLibrary()
    const lamp = await saveColour('Lamp')
    const { id } = await drawPage()
    await settled(id)
    const agent = connectAgent()
    await agent.start()
    await agent.call('edit_items', { ids: [lamp.id], note: 'Goes with the zebrafish' })
    for (const kind of ['board', 'style']) await agent.call('add_to_group', { kind, name: `Zebrafish ${kind}s`, ids: [lamp.id], create: true })
    await openMarkup(id)
    await coverSecret()
    await done()
    await until('the note taken off', async () => (await get(lamp.id)).note === '')
    await library.evaluate(async (wanted) => {
      await window.crumbs.moveToBin([wanted])
      await window.crumbs.deleteForever([wanted])
    }, id)
    assert.equal(await get(id), null)
    const line = library.getByRole('status').filter({ hasText: 'Crumbs took words off here' })
    const { boardIds: [boardId], styleIds: [styleId] } = await get(lamp.id)
    for (const [kind, hash] of [['board', `#/board/${boardId}`], ['style', `#/style/${styleId}`]]) {
      await library.evaluate((place) => { location.hash = place }, hash)
      await line.getByText(`Zebrafish ${kind}s`).waitFor()
      await sleep(300)
      await library.screenshot({ path: join(shots, `taken-${kind}.png`) })
      await line.getByRole('button', { name: kind === 'board' ? /^Put back/ : /^Delete/ }).click()
      await line.waitFor({ state: 'detached' })
    }
    assert.ok((await library.evaluate(() => window.crumbs.boards())).some(({ name }) => name === 'Zebrafish boards'))
    assert.ok(!(await library.evaluate(() => window.crumbs.styles())).some(({ name }) => name === 'Zebrafish styles'))
    await library.evaluate((wanted) => { location.hash = `#/?item=${wanted}` }, lamp.id)
    await line.getByText('Goes with the zebrafish').waitFor()
    await sleep(300)
    await library.screenshot({ path: join(shots, 'taken-item.png') })
    assert.doesNotMatch((await agent.call('get', { id: lamp.id })).words, /goes with/i)
    agent.stop()
    await line.getByRole('button', { name: 'Put back note Goes with the zebrafish' }).click()
    await until('the note back', async () => (await get(lamp.id)).note === 'Goes with the zebrafish')
    await line.waitFor({ state: 'detached' })
  })

  await step('a picture copied with its comments is covered on the clipboard too', async () => {
    for (let round = 0; round < 3; round++) {
      const { id } = await drawPage({ title: 'With comments' })
      await openMarkup(id)
      await library.keyboard.press('c')
      const box = await editor().getByRole('application', { name: 'Picture' }).locator('img').boundingBox()
      await library.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.85)
      await library.keyboard.type('look')
      await done()
      await library.getByRole('button', { name: 'Copy with comments' }).click()
      await until('the picture with its comments copied', async () => showsSecret(await copied() ?? '').catch(() => false))
      await openMarkup(id)
      await coverSecret()
      await done()
      assert.equal(await showsSecret(await copied()), false)
    }
  })

  await step('closing the window ends the marking too', async () => {
    asked.length = 0
    const { id } = await drawPage({ title: 'Closing' })
    await openMarkup(id)
    await coverSecret()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).close())
    await until('the window closed', () => app.evaluate(({ BrowserWindow }) => !BrowserWindow.getAllWindows().some((window) => window.webContents.getURL().includes('library.html') && window.isVisible())))
    await app.close()
    await launch()
    const item = await settled(id)
    assert.deepEqual([item.hidesPart, item.isBeingMarked], [true, false])
    assert.equal(await showsSecret(item.image), false)
  })

  await step('a picture deleted for good lets the marks go by itself, and the notices close by themselves', async () => {
    const gone = await drawPage({ title: 'Gone' })
    await openMarkup(gone.id)
    await coverSecret()
    await library.evaluate(async (id) => {
      const binning = window.crumbs.moveToBin([id])
      const deleting = window.crumbs.deleteForever([id])
      await Promise.all([binning, deleting])
    }, gone.id)
    await isClosed()
    await library.getByText(/deleted for good|Moved to the bin with your marks/).first().waitFor()
    await until('the notice gone', async () => !(await library.getByText(/deleted for good|Moved to the bin with your marks/).count()))

    const { id } = await drawPage({ title: 'Binned by an agent' })
    await openMarkup(id)
    await coverSecret()
    const agent = connectAgent()
    await agent.start()
    const { changeId } = JSON.parse((await agent.call('move_to_bin', { ids: [(await drawPage({ title: 'Other' })).id] })).words)
    assert.ok(changeId)
    await library.evaluate((wanted) => window.crumbs.moveToBin([wanted]), id)
    await isClosed()
    await library.getByText('Moved to the bin with your marks').waitFor()
    await library.evaluate((wanted) => window.crumbs.restoreFromBin([wanted]), id)
    await until('the notice gone by itself', async () => !(await library.getByText('Moved to the bin with your marks').count()))
    agent.stop()
  })

  assert.deepEqual(errors, [])
  console.log('All hide checks passed')
} finally {
  const running = app?.process()
  const hasQuit = !app || await Promise.race([app.close().then(() => true, () => true), sleep(15_000, false)])
  if (!hasQuit) running.kill('SIGKILL')
  ai.close()
  await desktop?.close()
  await rm(place, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((error) => console.log(`    left behind: ${error.message}`))
}
