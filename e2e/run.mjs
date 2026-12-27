import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright'

const shots = join(import.meta.dirname, 'shots')
await mkdir(shots, { recursive: true })
const userData = await mkdtemp(join(tmpdir(), 'crumbs-e2e-'))
const packaged = process.env.CRUMBS_APP

const launch = async () => {
  const app = await _electron.launch({
    ...(packaged ? { executablePath: packaged, args: [] } : { args: [...(process.platform === 'linux' ? ['--disable-gpu'] : []), join(import.meta.dirname, '..')] }),
    env: { ...process.env, CRUMBS_USER_DATA: userData }
  })
  const page = async (part) => {
    for (let i = 0; i < 100; i++) {
      const match = app.windows().find((window) => window.url().includes(part))
      if (match) return match
      await new Promise((done) => setTimeout(done, 100))
    }
    throw new Error(`No ${part} window`)
  }
  return { app, library: await page('library.html'), button: await page('#button'), panel: await page('#panel') }
}

const until = async (what, check) => {
  for (let i = 0; i < 100; i++) {
    const value = await check()
    if (value) return value
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error(`Timed out: ${what}`)
}
const step = async (name, run) => {
  const started = performance.now()
  await run()
  console.log(`ok  ${name} (${Math.round(performance.now() - started)} ms)`)
}

let session = await launch()
const errors = []
for (const window of [session.library, session.button, session.panel]) {
  window.on('pageerror', (error) => errors.push(error.message))
  window.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
}
const items = (query = {}) => session.library.evaluate((q) => window.crumbs.query(q), query)
const panelVisible = () => session.app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#panel')).isVisible())

try {
  const mac = process.platform === 'darwin'
  const permission = await session.library.evaluate(() => window.crumbs.screenPermission())
  console.log(`screen permission: ${permission}`)

  await step('the button opens the field, ready to type', async () => {
    await session.button.getByRole('button').click()
    await session.panel.getByRole('textbox', { name: 'Note' }).waitFor()
    await until('panel shown', panelVisible)
    await until('field focused', () => session.panel.evaluate(() => document.activeElement?.tagName === 'INPUT'))
    await session.panel.waitForTimeout(500)
    await session.panel.screenshot({ path: join(shots, 'panel.png'), omitBackground: true })
  })

  const hasShot = await session.panel.getByRole('button', { name: 'Remove picture' }).isVisible()
  if (!mac) assert.ok(hasShot)
  await step(`Enter saves ${hasShot ? 'the screen with the note' : 'the note'}`, async () => {
    await session.panel.keyboard.type('warm office light')
    await session.panel.keyboard.press('Enter')
    await until('saved', async () => (await items()).total === 1)
    const [item] = (await items({ text: 'office' })).items
    assert.equal(item.type, hasShot ? 'image' : 'note')
    if (hasShot) {
      assert.equal(item.note, 'warm office light')
      assert.ok(item.width > 600 && item.colorsByDominance.length > 0)
      const loaded = await session.library.evaluate(async (url) => (await createImageBitmap(await (await fetch(url)).blob())).width, item.image)
      assert.equal(loaded, item.width)
    }
    await until('panel hidden again', async () => !(await panelVisible()))
  })

  await step('Escape closes without saving', async () => {
    await session.button.getByRole('button').click()
    await until('panel shown', panelVisible)
    await session.panel.getByRole('textbox', { name: 'Note' }).waitFor()
    await session.panel.keyboard.press('Escape')
    await until('panel hidden', async () => !(await panelVisible()))
    assert.equal((await items()).total, 1)
  })

  await step('closing the field with the menu does not break capture or keep the old note', async () => {
    await session.button.getByRole('button').click()
    await session.panel.getByRole('textbox', { name: 'Note' }).fill('left behind')
    await session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('#panel')).close())
    await until('panel hidden', async () => !(await panelVisible()))
    await session.button.getByRole('button').click()
    await until('panel shown again', panelVisible)
    await until('empty note', async () => (await session.panel.getByRole('textbox', { name: 'Note' }).inputValue()) === '')
    await session.panel.keyboard.press('Escape')
    await until('panel hidden', async () => !(await panelVisible()))
  })

  await step('a transparent picture gets a light thumbnail and copies', async () => {
    const id = await session.library.evaluate(async () => {
      const canvas = new OffscreenCanvas(300, 200)
      canvas.getContext('2d').fillRect(100, 50, 100, 100)
      const blob = await canvas.convertToBlob({ type: 'image/webp' })
      return (await window.crumbs.save({ kind: 'image', bytes: new Uint8Array(await blob.arrayBuffer()) })).id
    })
    const corner = await session.library.evaluate(async (item) => {
      const bitmap = await createImageBitmap(await (await fetch(`media://thumb/${item}`)).blob())
      const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
      pen.drawImage(bitmap, 0, 0)
      return pen.getImageData(2, 2, 1, 1).data[0]
    }, id)
    assert.ok(corner > 245)
    await session.library.evaluate((item) => window.crumbs.copyImage(item), id)
    await session.library.evaluate((item) => window.crumbs.moveToBin([item]), id)
  })

  await step('a save still running when the app quits is kept', async () => {
    const before = (await items()).total
    await session.library.evaluate(() => {
      const canvas = new OffscreenCanvas(3000, 2000)
      canvas.getContext('2d').fillRect(0, 0, 900, 900)
      void canvas.convertToBlob({ type: 'image/webp' }).then(async (blob) => {
        void window.crumbs.save({ kind: 'image', bytes: new Uint8Array(await blob.arrayBuffer()), note: 'last second' })
        window.saveSent = true
      })
    })
    await session.library.waitForFunction(() => window.saveSent)
    await session.app.close()
    session = await launch()
    assert.equal((await items()).total, before + 1)
  })

  await step('shortcuts are registered', async () => {
    const registered = await session.app.evaluate(({ globalShortcut }) => ['Alt+Shift+S', 'Alt+Shift+A', 'Alt+Shift+F'].map((key) => globalShortcut.isRegistered(key)))
    assert.deepEqual(registered, [true, true, true])
  })

  await step('a board keeps its items after a restart', async () => {
    const [item] = (await items()).items
    await session.library.evaluate((id) => window.crumbs.createBoard('Studio', [id]), item.id)
    await session.library.screenshot({ path: join(shots, 'library.png') })
    await session.app.close()
    session = await launch()
    const [board] = await session.library.evaluate(() => window.crumbs.boards())
    assert.deepEqual([board.name, board.count], ['Studio', 1])
  })

  assert.deepEqual(errors, [])
  console.log('All app checks passed')
} finally {
  await session.app.close().catch(() => {})
  await rm(userData, { recursive: true, force: true })
}
