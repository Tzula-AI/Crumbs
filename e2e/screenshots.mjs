import assert from 'node:assert/strict'
import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function checkScreenshots({ session, step, until, items, newest, countOf, folder }) {
  await step('screenshots come in by themselves, and the ones already there with one click', async () => {
    const draw = (width, height, colour) => session.library.evaluate(async ([w, h, fill]) => {
      const canvas = new OffscreenCanvas(w, h)
      const pen = canvas.getContext('2d')
      pen.fillStyle = fill
      pen.fillRect(0, 0, w, h)
      return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())]
    }, [width, height, colour])
    const put = async (name, picture) => writeFile(join(folder, name), Uint8Array.from(await picture))
    const status = () => session.library.evaluate(() => window.crumbs.screenshotStatus())
    const taken = new Date('2025-06-01T10:00:00Z')
    await session.app.evaluate(({ shell }) => {
      globalThis.trashed = []
      shell.trashItem = async (path) => { globalThis.trashed.push(path); process.getBuiltinModule('node:fs').rmSync(path) }
    })
    await mkdir(folder, { recursive: true })
    await Promise.all(Array.from({ length: 30 }, async (_, at) => {
      const name = `Screenshot 2025-06-01 at 10.00.${at + 10}.png`
      await put(name, draw(200 + at, 100, '#2743d8'))
      await utimes(join(folder, name), taken, taken)
    }))
    await put('Holiday.png', draw(90, 90, '#00ff00'))
    const before = await countOf()
    const focused = () => session.app.evaluate(({ BrowserWindow }) => [BrowserWindow.getFocusedWindow()?.id, ...BrowserWindow.getAllWindows().filter((window) => window.isVisible()).map(({ id }) => id)])
    const windows = await focused()
    await session.library.evaluate(() => window.crumbs.updateSettings({ addsScreenshots: true, trashesScreenshots: true }))
    await until('the folder read', async () => (await status()).state === 'ready')
    assert.equal((await status()).waiting, 30)
    assert.equal(await countOf(), before)

    await put('Screenshot 2026-12-28 at 4.43.00 PM.png', draw(333, 111, '#ff3b1f'))
    const started = performance.now()
    const item = await until('the new screenshot', async () => { const found = await newest(); return found.width === 333 && found })
    assert.ok(performance.now() - started < 2000, `${Math.round(performance.now() - started)} ms`)
    assert.equal(item.title, 'Screenshot')
    assert.deepEqual(await focused(), windows)
    await until('the file in the Trash', async () => !(await readdir(folder)).includes('Screenshot 2026-12-28 at 4.43.00 PM.png'))

    await session.library.evaluate(() => window.crumbs.bringInScreenshots())
    await until('all of them', async () => (await status()).done === 30)
    const { items: all } = await items()
    assert.equal(all.length, before + 31)
    assert.equal(all.filter(({ createdAt }) => createdAt === taken.getTime()).length, 30)
    assert.deepEqual(await readdir(folder), ['Holiday.png'])
    assert.equal(await session.app.evaluate(() => globalThis.trashed.length), 31)
    await session.library.evaluate(async (ids) => {
      await window.crumbs.updateSettings({ addsScreenshots: false, trashesScreenshots: false })
      await window.crumbs.moveToBin(ids)
    }, all.filter(({ title }) => title === 'Screenshot').map(({ id }) => id))
  })
}
