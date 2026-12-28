import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { KnownBrowsers, type System } from '../../src/main/connect/known-browsers'
import { registryKeys } from '../../src/main/connect/windows-browsers'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'crumbs-browsers-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

const at = (path: string) => (path.startsWith('~/') ? join(root, 'other', path.slice(2)) : join(root, 'main', path))
const known = (system: System) => new KnownBrowsers(system, { main: join(root, 'main'), other: join(root, 'other') })
function used(profile: string, file = 'Local State') {
  mkdirSync(at(profile), { recursive: true })
  writeFileSync(join(at(profile), file), '')
}
const folders = (system: System) => known(system).found().map(({ name, hostFolders }) => [name, hostFolders.map((folder) => folder.replace(`${root}/main/`, '').replace(`${root}/other/`, '~/'))])

test.skipIf(process.platform === 'win32')('each browser on Linux is registered where it looks', () => {
  for (const profile of ['google-chrome', 'google-chrome-beta', 'google-chrome-unstable', 'BraveSoftware/Brave-Browser', 'microsoft-edge-dev', 'opera', 'net.imput.helium', 'thorium']) used(profile)
  expect(folders('linux')).toEqual([
    ['Google Chrome', ['google-chrome/NativeMessagingHosts']],
    ['Chrome Beta', ['google-chrome-beta/NativeMessagingHosts']],
    ['Chrome Dev', ['google-chrome-unstable/NativeMessagingHosts']],
    ['Brave', ['BraveSoftware/Brave-Browser/NativeMessagingHosts']],
    ['Edge Dev', ['microsoft-edge-dev/NativeMessagingHosts']],
    ['Opera', ['opera/NativeMessagingHosts', 'google-chrome/NativeMessagingHosts']],
    ['Helium', ['net.imput.helium/NativeMessagingHosts', 'google-chrome/NativeMessagingHosts']],
    ['Thorium', ['thorium/NativeMessagingHosts']]
  ])
})

test.skipIf(process.platform === 'win32')('browsers on a Mac that look in the folder of Chrome are registered there too', () => {
  for (const profile of ['BraveSoftware/Brave-Browser', 'com.operasoftware.Opera', 'Arc/User Data', 'Dia/User Data', 'Comet', 'com.openai.atlas/browser-data/host', 'Microsoft Edge']) used(profile)
  for (const profile of ['Firefox', 'zen']) used(profile, 'profiles.ini')
  const chrome = 'Google/Chrome/NativeMessagingHosts'
  expect(folders('darwin')).toEqual([
    ['Brave', ['BraveSoftware/Brave-Browser/NativeMessagingHosts', chrome]],
    ['Microsoft Edge', ['Microsoft Edge/NativeMessagingHosts']],
    ['Opera', ['com.operasoftware.Opera/NativeMessagingHosts', chrome]],
    ['Arc', ['Arc/User Data/NativeMessagingHosts', chrome]],
    ['Dia', ['Dia/User Data/NativeMessagingHosts', chrome]],
    ['Comet', ['Comet/NativeMessagingHosts', chrome]],
    ['ChatGPT Atlas', ['com.openai.atlas/browser-data/host/NativeMessagingHosts', 'OpenAI/ChatGPT Atlas/NativeMessagingHosts']],
    ['Firefox', ['Mozilla/NativeMessagingHosts']],
    ['Zen', ['Mozilla/NativeMessagingHosts']]
  ])
})

test('a folder that another program made does not count as a browser', () => {
  mkdirSync(at('google-chrome/NativeMessagingHosts'), { recursive: true })
  mkdirSync(at('~/.mozilla/native-messaging-hosts'), { recursive: true })
  expect(known('linux').found()).toEqual([])
})

test.skipIf(process.platform === 'win32')('Firefox and its relatives share one folder, and no old folder is made that would hide a profile', () => {
  used('mozilla/firefox', 'profiles.ini')
  used('librewolf/librewolf', 'profiles.ini')
  used('~/.waterfox', 'profiles.ini')
  used('zen', 'profiles.ini')
  const shared = '~/.mozilla/native-messaging-hosts'
  expect(folders('linux')).toEqual([['Firefox', [shared]], ['Zen', [shared]], ['LibreWolf', [shared]], ['Waterfox', [shared, '~/.waterfox/native-messaging-hosts']]])
  expect(known('linux').found()[0]).toMatchObject({ kind: 'firefox', address: 'about:debugging#/runtime/this-firefox' })
})

test('a browser from Flatpak or Snap is shown as closed off, unless the normal one is there too', () => {
  for (const folder of ['~/.var/app/com.google.Chrome', '~/.var/app/org.mozilla.firefox', '~/snap/chromium']) mkdirSync(at(folder), { recursive: true })
  used('google-chrome')
  expect(known('linux').found().map(({ name, kind, isClosedOff }) => [name, kind, isClosedOff])).toEqual([['Google Chrome', 'chromium', false], ['Chromium', 'chromium', true], ['Firefox', 'firefox', true]])
  expect(known('darwin').found()).toEqual([])
})

test('Windows finds browsers by their profile and registers by key', () => {
  for (const profile of ['Google/Chrome SxS/User Data', '~/Opera Software/Opera GX Stable', 'Perplexity/Comet/User Data']) used(profile)
  used('~/Mozilla/Firefox', 'profiles.ini')
  expect(known('win32').found().map(({ name, address, hostFolders }) => [name, address, hostFolders])).toEqual([
    ['Chrome Canary', 'chrome://extensions', []], ['Opera GX', 'opera://extensions', []], ['Comet', 'chrome://extensions', []], ['Firefox', 'about:debugging#/runtime/this-firefox', []]
  ])
  const keys = (wanted: string) => registryKeys.filter(({ kind }) => kind === wanted).map(({ key }) => key)
  expect(keys('firefox')).toEqual(['HKCU\\Software\\Mozilla\\NativeMessagingHosts\\ai.tzula.crumbs'])
  for (const branch of ['Google\\Chrome', 'Chromium', 'Microsoft\\Edge', 'Thorium']) expect(keys('chromium')).toContain(`HKCU\\Software\\${branch}\\NativeMessagingHosts\\ai.tzula.crumbs`)
})
