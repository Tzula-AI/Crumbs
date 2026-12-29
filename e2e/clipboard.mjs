import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

export async function checkClipboard({ session, desktop, step, until, press, items, newest, countOf, isShown, screenShot, useTheme, untilNoteIsReady, closeNote, folder }) {
  const copy = (held) => session.app.evaluate(async ({ clipboard, ClipboardItem }, wanted) => {
    const asBlob = ([type, value]) => [type, typeof value === 'string' ? value : new Blob([new Uint8Array(value)], { type })]
    if (Object.keys(wanted).length) await clipboard.write([new ClipboardItem(Object.fromEntries(Object.entries(wanted).map(asBlob)))])
    else clipboard.clear()
  }, held)
  const shootThemes = async (name) => {
    for (const theme of ['dark', 'light']) {
      await useTheme(theme)
      screenShot(`clipboard/${name}-${theme}`)
    }
  }
  const saveCopied = () => desktop
    ? press('ctrl+shift+2')
    : session.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.flatMap(({ submenu }) => submenu.items).find(({ label }) => label === 'Save what you copied').click())
  const dockSays = (words) => until(words, async () => session.dock && (await session.dock.getByRole('alert').filter({ hasText: words }).count()) > 0 && isShown('#dock'))

  await step('the shortcut saves a copied picture, files, text, a colour and a link', async () => {
    const libraryWasShown = await isShown('library.html')
    const before = await countOf()
    const picture = await session.library.evaluate(async () => {
      const canvas = new OffscreenCanvas(320, 200)
      const pen = canvas.getContext('2d')
      pen.fillStyle = '#e07a3f'
      pen.fillRect(0, 0, 320, 200)
      return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())]
    })
    const page = { linux: 'chromium/x-source-url', darwin: 'org.chromium.source-url', win32: 'Chromium internal source URL' }[process.platform]
    await copy({ 'image/png': picture, 'text/html': '<img src="https://example.invalid/chair.png">', [`electron application/osclipboard;format="${page}"`]: 'https://example.invalid/chairs' })
    await saveCopied()
    await until('dock', () => session.dock)
    await untilNoteIsReady()
    await shootThemes('confirmation-picture')
    await closeNote('copied chair')
    const saved = await until('the note', async () => (await items({ text: 'copied chair' })).items[0])
    assert.deepEqual([saved.type, saved.width, saved.height, saved.url], ['image', 320, 200, 'https://example.invalid/chairs'])

    const files = [join(folder, 'price list.txt'), join(folder, 'plan.xyz')]
    for (const file of files) await writeFile(file, `inside ${file}`)
    await copy({ 'text/uri-list': files.map((file) => pathToFileURL(file).href).join('\r\n') })
    await saveCopied()
    await untilNoteIsReady()
    await shootThemes('confirmation-files')
    await closeNote('both papers')
    const both = await until('two files', async () => {
      const found = (await items({ limit: 2 })).items
      return found.every(({ note }) => note === 'both papers') && found
    })
    assert.deepEqual(both.map(({ fileName }) => fileName).sort(), ['plan.xyz', 'price list.txt'])

    for (const [text, type] of [['Copied words\nin two lines', 'note'], ['#3f7ae0', 'colour'], ['https://example.invalid/table', 'link']]) {
      const count = await countOf()
      await copy({ 'text/plain': text })
      await saveCopied()
      await untilNoteIsReady()
      if (type !== 'link') await shootThemes(`confirmation-${type}`)
      await closeNote()
      await until(type, async () => (await countOf()) === count + 1)
      assert.equal((await newest()).type, type)
    }
    assert.equal(await countOf(), before + 6)
    assert.equal(await isShown('library.html'), libraryWasShown)
  })

  await step('a copy marked as secret and an empty clipboard save nothing and say so', async () => {
    const before = await countOf()
    const mark = { linux: 'x-kde-passwordManagerHint', darwin: 'org.nspasteboard.ConcealedType', win32: 'ExcludeClipboardContentFromMonitorProcessing' }[process.platform]
    await copy({ 'text/plain': 'correct horse', [`electron application/osclipboard;format="${mark}"`]: 'marked' })
    await saveCopied()
    await dockSays('That was marked as secret, so it was not saved.')
    await shootThemes('confirmation-secret')
    await copy({})
    await saveCopied()
    await dockSays('Nothing is copied.')
    await shootThemes('confirmation-empty')
    assert.equal(await countOf(), before)
  })

  await step('undo takes back what was copied', async () => {
    const before = await countOf()
    await copy({ 'text/plain': 'A thought to take back' })
    await saveCopied()
    await untilNoteIsReady()
    await until('saved', async () => (await countOf()) === before + 1)
    await session.dock.keyboard.press('ControlOrMeta+z')
    await until('taken back', async () => (await countOf()) === before)
  })

  await step('the plus button adds a note, a link, files and what is copied, also onto an open board', async () => {
    const { library } = session
    await library.evaluate(() => window.crumbs.updateSettings({ hasFinishedSetup: true }))
    await library.reload()
    await session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('library.html')).show())
    const before = await countOf()
    const plus = library.getByRole('button', { name: 'Add', exact: true })
    const choose = async (name) => {
      await plus.click()
      await library.getByRole('menuitem', { name }).click()
    }
    await plus.waitFor()
    await sleep(500)
    await shootThemes('button')
    await plus.click()
    await library.getByRole('menuitem', { name: 'Write a note' }).waitFor()
    await shootThemes('menu')
    await library.getByRole('menuitem', { name: 'Write a note' }).click()
    const words = library.getByRole('textbox', { name: 'Note' })
    await words.fill('Ask about the lamp\nand its price')
    await shootThemes('note')
    await words.press('Escape')
    await words.waitFor({ state: 'detached' })
    await choose('Write a note')
    assert.equal(await words.inputValue(), 'Ask about the lamp\nand its price')
    await words.press('ControlOrMeta+Enter')
    await until('the note', async () => (await countOf()) === before + 1)
    const written = await newest()
    assert.deepEqual([written.type, written.note], ['note', 'Ask about the lamp\nand its price'])
    await words.waitFor({ state: 'detached' })

    await copy({ 'text/plain': 'https://example.invalid/lamp' })
    await choose('Add a link')
    const link = library.getByRole('textbox', { name: 'Link' })
    await until('the copied link', async () => (await link.inputValue()) === 'https://example.invalid/lamp')
    await shootThemes('link')
    await link.fill('not a link')
    await link.press('Enter')
    await library.getByRole('alert').filter({ hasText: 'Only web links can be saved.' }).waitFor()
    await shootThemes('link-problem')
    await link.fill('https://example.invalid/lamp')
    await link.press('Enter')
    await until('the link', async () => (await countOf()) === before + 2)
    await link.waitFor({ state: 'detached' })

    const board = await library.evaluate(() => window.crumbs.createBoard('Lamps'))
    await library.evaluate((id) => { location.hash = `#/board/${id}` }, board.id)
    await library.getByRole('application', { name: 'Lamps board' }).waitFor()
    const picker = library.waitForEvent('filechooser')
    await choose('Add files')
    await (await picker).setFiles([join(folder, 'price list.txt'), join(folder, 'plan.xyz')])
    const onBoard = async () => (await library.evaluate((id) => window.crumbs.board(id), board.id)).items.length
    await until('two files on the board', async () => (await onBoard()) === 2)
    await copy({ 'text/plain': 'Warm light only' })
    await choose(/^Save what you copied/)
    await until('the copy on the board', async () => (await onBoard()) === 3)
    await until('all three in view', () => library.evaluate(() => {
      const view = document.querySelector('[role="application"]').getBoundingClientRect()
      const pieces = [...document.querySelectorAll('[data-piece]')].map((piece) => piece.getBoundingClientRect())
      return pieces.length === 3 && pieces.every(({ left, right, top, bottom }) => left >= view.left && right <= view.right && top >= view.top && bottom <= view.bottom)
    }))
    await sleep(500)
    await shootThemes('board')
    await library.evaluate(async (id) => {
      const { items } = await window.crumbs.board(id)
      await window.crumbs.deleteBoardKeepingItems(id)
      await window.crumbs.moveToBin(items.map((item) => item.id))
      location.hash = '#/?settings=1'
    }, board.id)
    await library.getByText('Shortcuts', { exact: true }).scrollIntoViewIfNeeded()
    await library.getByText('Save what you copied').first().waitFor()
    await shootThemes('settings')
    await library.evaluate(() => { location.hash = '#/' })
  })
}
