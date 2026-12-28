import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { EXTENSION_ID, FIREFOX_ID, HOST_NAME } from '@shared/bridge'
import firefox from '../../extension/firefox.json'
import manifest from '../../extension/manifest.json'
import { Installation } from '../../src/main/connect/install'
import { pageInWindow } from '../../src/main/connect/pages'

let home: string
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "crumbs o'home-")) })
afterEach(() => rmSync(home, { recursive: true, force: true }))

const isMac = process.platform === 'darwin'
const chromium = isMac ? 'Chromium' : 'chromium'
const firefoxProfile = isMac ? 'Firefox' : 'mozilla/firefox'
const firefoxHosts = isMac ? 'config/Mozilla/NativeMessagingHosts' : '.mozilla/native-messaging-hosts'

function installation() {
  for (const folder of ['bridge', 'extension', 'firefox', join('config', chromium), join('config', firefoxProfile)]) mkdirSync(join(home, folder), { recursive: true })
  for (const file of ['bridge/host.cjs', 'bridge/agent.cjs', 'extension/manifest.json', 'firefox/crumbs.xpi', join('config', chromium, 'Local State'), join('config', firefoxProfile, 'profiles.ini')]) writeFileSync(join(home, file), file)
  return new Installation({
    dir: join(home, 'data'), builtBridge: join(home, 'bridge'), builtExtension: join(home, 'extension'), builtFirefox: join(home, 'firefox'), extensionFolder: join(home, 'browser-extension'),
    version: '1', runtime: '/opt/Crumbs', open: { command: '/opt/Crumbs', args: [], env: {} }, homes: { main: join(home, 'config'), other: home }
  })
}

test('the id the browser gives the extension is the one the host allows', () => {
  const digest = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32)
  expect(firefox.browser_specific_settings.gecko.id).toBe(FIREFOX_ID)
  expect([...digest].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join('')).toBe(EXTENSION_ID)
})

test('nothing reaches a browser until the extension is turned on, and turning it off removes it', () => {
  const made = installation()
  const host = join(home, 'config', chromium, 'NativeMessagingHosts', `${HOST_NAME}.json`)
  made.refreshBridge()
  expect(existsSync(host)).toBe(false)
  made.addExtension()
  const written = JSON.parse(readFileSync(host, 'utf8'))
  expect(written).toMatchObject({ name: HOST_NAME, type: 'stdio', allowed_origins: [`chrome-extension://${EXTENSION_ID}/`] })
  expect(statSync(written.path).mode & 0o777).toBe(0o700)
  expect(readFileSync(written.path, 'utf8')).toContain("o'\\''home")
  expect(made.browsersFound().map(({ name }) => name)).toEqual(['Chromium', 'Firefox'])
  const forFirefox = join(home, firefoxHosts, `${HOST_NAME}.json`)
  expect(JSON.parse(readFileSync(forFirefox, 'utf8'))).toEqual({ name: HOST_NAME, description: expect.any(String), path: written.path, type: 'stdio', allowed_extensions: [FIREFOX_ID] })
  expect(readFileSync(join(home, 'browser-extension/manifest.json'), 'utf8')).toBe('extension/manifest.json')
  const place = () => JSON.parse(readFileSync(join(home, 'data/place.json'), 'utf8'))
  expect(place().isExtensionOn).toBe(true)
  made.removeExtension()
  expect(place().isExtensionOn).toBe(false)
  expect([existsSync(host), existsSync(forFirefox)]).toEqual([false, false])
})

test('a signed Firefox extension replaces the temporary one and changes the steps', () => {
  const made = installation()
  const firefoxFound = () => made.browsersFound().find(({ name }) => name === 'Firefox')
  made.addExtension()
  expect(firefoxFound()).toMatchObject({ isLasting: false, address: 'about:debugging#/runtime/this-firefox' })
  expect(readFileSync(made.pathFor('firefox'), 'utf8')).toBe('firefox/crumbs.xpi')
  writeFileSync(join(home, 'firefox/crumbs-signed.xpi'), 'signed')
  made.addExtension()
  expect(firefoxFound()).toMatchObject({ isLasting: true, address: 'about:addons' })
  expect(readFileSync(made.pathFor('firefox'), 'utf8')).toBe('signed')
})

const page = (title: string, x = 0) => ({ tabId: 1, url: '', siteName: '', title, bounds: { x, y: 0, width: 1000, height: 800 }, isFront: false, canRead: true })
const bounds = { x: 0, y: 0, width: 1000, height: 800 }

test('another window over the browser is not mistaken for the page', () => {
  const pages = [page('Posters'), page('Mail')]
  expect(pageInWindow({ title: 'Mail - Chromium', appName: 'Chromium', bounds }, pages)).toBe(pages[1])
  expect(pageInWindow({ title: 'notes.txt', appName: 'Konsole', bounds }, pages)).toBeNull()
  expect(pageInWindow({ title: 'notes.txt', appName: 'Konsole', bounds }, [pages[0]])).toBeNull()
  expect(pageInWindow({ title: 'New title - Chromium', appName: 'Chromium', bounds }, [pages[0]])).toBe(pages[0])
  expect(pageInWindow({ title: 'New title - Chromium', appName: 'Chromium', bounds }, pages)).toBeNull()
  expect(pageInWindow({ title: 'Posters - Chromium', appName: 'Chromium', bounds }, [page('Posters', 1500)])).toBeNull()
})
