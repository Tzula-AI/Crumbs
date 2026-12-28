import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ExtensionKind } from '@shared/types'

export type System = 'linux' | 'darwin' | 'win32'

export interface Homes {
  main: string
  other: string
}

export interface LocalBrowser {
  name: string
  kind: ExtensionKind
  address: string
  hostFolders: string[]
  isClosedOff: boolean
}

type Folders = string | [profile: string, ...alsoReads: string[]]

interface ChromiumBrowser extends Partial<Record<System, Folders>> {
  name: string
  scheme?: string
}

interface FirefoxBrowser extends Record<System, string[]> {
  name: string
  ownHosts?: Partial<Record<System, string>>
}

const OTHER = '~/'
const MAC_CHROME = 'Google/Chrome'
const FIREFOX_ADDRESS = 'about:debugging#/runtime/this-firefox'

const CHROMIUM_BROWSERS: ChromiumBrowser[] = [
  { name: 'Google Chrome', linux: 'google-chrome', darwin: MAC_CHROME, win32: 'Google/Chrome/User Data' },
  { name: 'Chrome Beta', linux: 'google-chrome-beta', darwin: 'Google/Chrome Beta', win32: 'Google/Chrome Beta/User Data' },
  { name: 'Chrome Dev', linux: 'google-chrome-unstable', darwin: 'Google/Chrome Dev', win32: 'Google/Chrome Dev/User Data' },
  { name: 'Chrome Canary', linux: 'google-chrome-canary', darwin: 'Google/Chrome Canary', win32: 'Google/Chrome SxS/User Data' },
  { name: 'Chromium', linux: 'chromium', darwin: 'Chromium', win32: 'Chromium/User Data' },
  { name: 'Brave', scheme: 'brave', linux: 'BraveSoftware/Brave-Browser', darwin: ['BraveSoftware/Brave-Browser', MAC_CHROME], win32: 'BraveSoftware/Brave-Browser/User Data' },
  { name: 'Brave Beta', scheme: 'brave', linux: 'BraveSoftware/Brave-Browser-Beta', darwin: ['BraveSoftware/Brave-Browser-Beta', MAC_CHROME], win32: 'BraveSoftware/Brave-Browser-Beta/User Data' },
  { name: 'Brave Nightly', scheme: 'brave', linux: 'BraveSoftware/Brave-Browser-Nightly', darwin: ['BraveSoftware/Brave-Browser-Nightly', MAC_CHROME], win32: 'BraveSoftware/Brave-Browser-Nightly/User Data' },
  { name: 'Microsoft Edge', scheme: 'edge', linux: 'microsoft-edge', darwin: 'Microsoft Edge', win32: 'Microsoft/Edge/User Data' },
  { name: 'Edge Beta', scheme: 'edge', linux: 'microsoft-edge-beta', darwin: 'Microsoft Edge Beta', win32: 'Microsoft/Edge Beta/User Data' },
  { name: 'Edge Dev', scheme: 'edge', linux: 'microsoft-edge-dev', darwin: 'Microsoft Edge Dev', win32: 'Microsoft/Edge Dev/User Data' },
  { name: 'Edge Canary', scheme: 'edge', darwin: 'Microsoft Edge Canary', win32: 'Microsoft/Edge SxS/User Data' },
  { name: 'Vivaldi', scheme: 'vivaldi', linux: 'vivaldi', darwin: 'Vivaldi', win32: 'Vivaldi/User Data' },
  { name: 'Opera', scheme: 'opera', linux: ['opera', 'google-chrome'], darwin: ['com.operasoftware.Opera', MAC_CHROME], win32: '~/Opera Software/Opera Stable' },
  { name: 'Opera GX', scheme: 'opera', darwin: ['com.operasoftware.OperaGX', MAC_CHROME], win32: '~/Opera Software/Opera GX Stable' },
  { name: 'Arc', scheme: 'arc', darwin: ['Arc/User Data', MAC_CHROME], win32: 'Packages/TheBrowserCompany.Arc_ttt1ap7aakyb4/LocalCache/Local/Arc/User Data' },
  { name: 'Dia', darwin: ['Dia/User Data', MAC_CHROME] },
  { name: 'Comet', darwin: ['Comet', MAC_CHROME], win32: 'Perplexity/Comet/User Data' },
  { name: 'ChatGPT Atlas', darwin: ['com.openai.atlas/browser-data/host', 'OpenAI/ChatGPT Atlas'] },
  { name: 'Helium', linux: ['net.imput.helium', 'google-chrome'], darwin: ['net.imput.helium', MAC_CHROME], win32: 'imput/Helium/User Data' },
  { name: 'Thorium', linux: 'thorium', darwin: 'Thorium', win32: 'Thorium/User Data' }
]

const FIREFOX_BROWSERS: FirefoxBrowser[] = [
  { name: 'Firefox', linux: ['~/.mozilla/firefox', 'mozilla/firefox', '~/snap/firefox/common/.mozilla/firefox'], darwin: ['Firefox'], win32: ['~/Mozilla/Firefox'] },
  { name: 'Zen', linux: ['~/.zen', 'zen'], darwin: ['zen'], win32: ['~/zen'] },
  { name: 'LibreWolf', linux: ['~/.librewolf', 'librewolf', 'librewolf/librewolf'], darwin: ['LibreWolf'], win32: ['~/librewolf'], ownHosts: { linux: '~/.librewolf' } },
  { name: 'Waterfox', linux: ['~/.waterfox', 'waterfox'], darwin: ['Waterfox'], win32: ['~/Waterfox'], ownHosts: { linux: '~/.waterfox', darwin: 'Waterfox' } },
  { name: 'Floorp', linux: ['~/.floorp', 'floorp'], darwin: ['Floorp'], win32: ['~/Floorp'] }
]

const CLOSED_OFF: Record<string, string[]> = {
  'Google Chrome': ['.var/app/com.google.Chrome'],
  Chromium: ['.var/app/org.chromium.Chromium', 'snap/chromium'],
  Brave: ['.var/app/com.brave.Browser', 'snap/brave'],
  'Microsoft Edge': ['.var/app/com.microsoft.Edge'],
  Vivaldi: ['.var/app/com.vivaldi.Vivaldi', 'snap/vivaldi'],
  Opera: ['.var/app/com.opera.Opera', 'snap/opera'],
  Firefox: ['.var/app/org.mozilla.firefox'],
  Zen: ['.var/app/app.zen_browser.zen'],
  Waterfox: ['.var/app/net.waterfox.waterfox']
}

export function homesOf(system: System): Homes {
  const home = homedir()
  switch (system) {
    case 'win32': return { main: process.env['LOCALAPPDATA'] || join(home, 'AppData', 'Local'), other: process.env['APPDATA'] || join(home, 'AppData', 'Roaming') }
    case 'darwin': return { main: join(home, 'Library/Application Support'), other: home }
    case 'linux': return { main: process.env['XDG_CONFIG_HOME'] || join(home, '.config'), other: home }
  }
}

export class KnownBrowsers {
  constructor(private readonly system: System, private readonly homes: Homes) {}

  found(): LocalBrowser[] {
    const reachable = [...this.chromium(({ profile }) => this.isUsed(profile, 'Local State')), ...this.firefox(({ profiles }) => profiles.some((profile) => this.isUsed(profile, 'profiles.ini')))]
    return [...reachable, ...this.closedOff(reachable)]
  }

  everyHostFolder(): string[] {
    return [...new Set([...this.chromium(() => true), ...this.firefox(() => true)].flatMap(({ hostFolders }) => hostFolders))]
  }

  private chromium(isWanted: (browser: { profile: string }) => boolean): LocalBrowser[] {
    return CHROMIUM_BROWSERS.flatMap(({ name, scheme = 'chrome', [this.system]: folders }) => {
      if (!folders) return []
      const [profile, ...alsoReads] = [folders].flat()
      if (!isWanted({ profile })) return []
      const hostFolders = this.system === 'win32' ? [] : [profile, ...alsoReads].map((folder) => join(this.at(folder), 'NativeMessagingHosts'))
      return [{ name, kind: 'chromium' as const, address: `${scheme}://extensions`, hostFolders, isClosedOff: false }]
    })
  }

  private firefox(isWanted: (browser: { profiles: string[] }) => boolean): LocalBrowser[] {
    return FIREFOX_BROWSERS.filter(({ [this.system]: profiles }) => isWanted({ profiles }))
      .map(({ name, ownHosts }) => ({ name, kind: 'firefox', address: FIREFOX_ADDRESS, hostFolders: this.firefoxHosts(ownHosts?.[this.system]), isClosedOff: false }))
  }

  private firefoxHosts(own: string | undefined): string[] {
    if (this.system === 'win32') return []
    const [shared, name] = this.system === 'linux' ? ['~/.mozilla', 'native-messaging-hosts'] : ['Mozilla', 'NativeMessagingHosts']
    const folders = own && existsSync(this.at(own)) ? [shared, own] : [shared]
    return folders.map((folder) => join(this.at(folder), name))
  }

  private closedOff(reachable: LocalBrowser[]): LocalBrowser[] {
    if (this.system !== 'linux') return []
    return Object.entries(CLOSED_OFF)
      .filter(([name, folders]) => !reachable.some((browser) => browser.name === name) && folders.some((folder) => existsSync(join(this.homes.other, folder))))
      .map(([name]) => ({ name, kind: FIREFOX_BROWSERS.some((browser) => browser.name === name) ? 'firefox' : 'chromium', address: '', hostFolders: [], isClosedOff: true }))
  }

  private isUsed(profile: string, writtenByBrowser: string): boolean {
    return existsSync(join(this.at(profile), writtenByBrowser))
  }

  private at(folder: string): string {
    return folder.startsWith(OTHER) ? join(this.homes.other, folder.slice(OTHER.length)) : join(this.homes.main, folder)
  }
}
