import assert from 'node:assert/strict'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'

export async function checkPutBack({ library, connectAgent, emptyLibrary, saveColour, drawPage, settled, openMarkup, coverSecret, done, get, until, shots, databaseFile }) {
  await emptyLibrary()
  const agent = connectAgent()
  await agent.start()
  const field = library.getByRole('textbox', { name: 'Note' })
  const back = (kind) => library.getByRole('button', { name: new RegExp(`^Put back ${kind}`) })
  const hideBeside = async (words) => {
    const lamp = await saveColour('Lamp')
    const { id } = await drawPage()
    await settled(id)
    await agent.call('edit_items', { ids: [lamp.id], ...words })
    await agent.call('add_to_group', { kind: 'board', name: 'Zebrafish board', ids: [lamp.id], create: true })
    await openMarkup(id)
    await coverSecret()
    await done()
    await library.evaluate((wanted) => { location.hash = `#/?item=${wanted}` }, lamp.id)
    return { id, lamp: lamp.id }
  }
  const noteHas = async (id, ...words) => {
    const { note } = await until(`${words} in the note`, async () => (await get(id)).note === await field.inputValue() && get(id))
    for (const word of words) assert.ok(note.includes(word), `${word}: ${JSON.stringify(note)}`)
    assert.equal(note.split('For the hall').length, 2, note)
  }
  const press = async (button, gap) => {
    await button.waitFor()
    await sleep(300)
    const box = await button.boundingBox()
    const at = [box.x + box.width / 2, box.y + box.height / 2]
    await library.mouse.click(...at)
    await sleep(gap)
    await library.mouse.down({ clickCount: 2 })
    await library.mouse.up({ clickCount: 2 })
    await sleep(600)
    return at
  }
  const waiting = (id) => library.evaluate(async (owner) => (await window.crumbs.takenOff(owner)).map(({ kind }) => kind).sort(), id)
  const words = { title: 'Zebrafish lamp', note: 'Goes with the zebrafish', add_tags: ['zebrafish'] }
  for (const name of ['Delete', 'Put back']) {
    const { lamp } = await hideBeside(words)
    const at = await press(library.getByRole('button', { name: `${name} title Zebrafish lamp` }), 150)
    assert.deepEqual(await waiting(lamp), ['note', 'tags'], `${name} clicked twice`)
    await library.mouse.click(...at)
    await until('a click of its own', async () => (await waiting(lamp)).join() === 'note')
    await library.getByRole('button', { name: `${name} note` }).press('Enter')
    await until('the keyboard', async () => !(await waiting(lamp)).length)
    if (name === 'Delete') continue
    const { id: second, lamp: beside } = await hideBeside(words)
    await library.evaluate((wanted) => { location.hash = `#/?item=${wanted}` }, second)
    const taken = async () => (await get(second)).hideNotice?.taken.length
    const before = await taken()
    await press(back('title'), 150)
    assert.equal(await taken(), before - 1, 'in the notice')
    const { boardIds: [board] } = await get(beside)
    await library.evaluate((place) => { location.hash = place }, `#/board/${board}`)
    await press(library.getByRole('button', { name: 'Delete name Zebrafish board' }), 150)
    assert.deepEqual(await waiting(board), [])
  }
  for (const gap of [0, 450]) {
    const { lamp } = await hideBeside({ note: 'Goes with the zebrafish' })
    await back('note').waitFor()
    await field.pressSequentially('For the hall')
    await sleep(gap)
    await back('note').click()
    await sleep(900)
    await noteHas(lamp, 'zebrafish', 'For the hall')
    await field.press('End')
    await field.pressSequentially('!')
    await sleep(900)
    await noteHas(lamp, 'zebrafish', 'For the hall', '!')
  }

  const { lamp } = await hideBeside({ title: 'Zebrafish lamp', add_tags: ['zebrafish'] })
  await library.getByRole('button', { name: 'Edit title' }).click()
  await library.getByRole('textbox', { name: 'Title' }).fill('Hall lamp')
  await back('title').click()
  await back('earlier title Hall lamp').waitFor()
  assert.equal((await get(lamp)).title, 'Zebrafish lamp')
  await library.getByRole('button', { name: 'Title: Zebrafish lamp' }).waitFor()
  await library.getByRole('textbox', { name: 'Add tag' }).fill('spring')
  await back('tags').click()
  await until('both tags', async () => {
    const { tags } = await get(lamp)
    return tags.includes('spring') && tags.includes('zebrafish')
  })
  const other = await hideBeside({ add_tags: ['zebrafish', 'garden', 'work'] })
  await back('tags').waitFor()
  await library.getByRole('button', { name: 'Remove garden' }).waitFor()
  await library.evaluate(() => {
    for (const name of ['Put back tags', 'Remove garden', 'Remove work']) [...document.querySelectorAll('button')].find((button) => button.ariaLabel?.startsWith(name)).click()
  })
  await sleep(900)
  assert.deepEqual((await get(other.lamp)).tags.filter((tag) => ['zebrafish', 'garden', 'work'].includes(tag)), ['zebrafish'])
  await library.evaluate((wanted) => { location.hash = `#/?item=${wanted}` }, lamp)
  const { boardIds: [board] } = await get(lamp)
  await library.evaluate((place) => { location.hash = place }, `#/board/${board}`)
  await back('name').waitFor()
  await library.getByRole('button', { name: 'Edit board name' }).click()
  await library.getByRole('textbox', { name: 'Board name' }).fill('Hall')
  await back('name').click()
  await back('earlier name Hall').waitFor()
  await library.getByRole('button', { name: 'Board name: Zebrafish board' }).waitFor()

  const failing = await hideBeside({ note: 'Goes with the zebrafish' })
  const db = new DatabaseSync(databaseFile)
  db.exec("CREATE TRIGGER no_notes BEFORE UPDATE OF note ON items WHEN NEW.note = 'For the hall' BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  await field.pressSequentially('For the hall')
  await back('note').click()
  await library.getByText('What you typed could not be saved, so nothing else was changed.').first().waitFor()
  await library.screenshot({ path: join(shots, 'save-failed.png') })
  assert.deepEqual([(await get(failing.lamp)).note, await field.inputValue(), await back('note').count()], ['', 'For the hall', 1])
  db.exec('DROP TRIGGER no_notes')
  db.close()
  await back('note').click()
  await sleep(900)
  await noteHas(failing.lamp, 'zebrafish', 'For the hall')

  const closed = await hideBeside({ note: 'Goes with the zebrafish' })
  await library.evaluate((wanted) => { location.hash = `#/?item=${wanted}` }, closed.id)
  await back('note').waitFor()
  await field.pressSequentially('For the hall')
  await library.evaluate(() => {
    const buttons = [...document.querySelectorAll('[role="status"] button')]
    buttons.find((button) => button.ariaLabel?.startsWith('Put back note')).click()
    buttons.find((button) => button.textContent === 'OK').click()
  })
  await until('the notice closed', async () => !(await get(closed.id)).hideNotice)
  assert.deepEqual([(await get(closed.lamp)).note, (await get(closed.id)).note], ['Goes with the zebrafish', 'For the hall'])
  agent.stop()
}
