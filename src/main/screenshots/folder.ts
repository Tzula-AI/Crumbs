import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Run } from '../updates/install'

export interface Places {
  platform: NodeJS.Platform
  home: string
  desktop: string
  pictures: string
}

const windowsFolders = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders'
const windowsScreenshots = '{B7BEDE81-DF94-4682-A7D8-57A52620B86F}'

export async function screenshotFolder(places: Places, run: Run): Promise<string> {
  const { platform, desktop, pictures } = places
  const chosen = await chosenFolder(places, run).catch(() => '')
  if (chosen && (await isFolder(chosen))) return chosen
  return platform === 'darwin' ? desktop : join(pictures, 'Screenshots')
}

async function chosenFolder({ platform, home }: Places, run: Run): Promise<string> {
  if (platform === 'darwin') {
    return asPath((await run('/usr/bin/defaults', ['read', 'com.apple.screencapture', 'location'])).trim(), home)
  }
  if (platform === 'win32') {
    const answer = await run(join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'reg.exe'), ['query', windowsFolders, '/v', windowsScreenshots])
    return (/REG_(?:EXPAND_)?SZ\s+(.+)/.exec(answer)?.[1].trim() ?? '').replace(/%([^%]+)%/g, (_whole, name: string) => process.env[name] ?? '')
  }
  const spectacle = await readFile(join(home, '.config/spectaclerc'), 'utf8').catch(() => '')
  const inSpectacle = /^(?:imageSaveLocation|defaultSaveLocation)=(.+)$/m.exec(spectacle)?.[1].trim()
  if (inSpectacle) return asPath(inSpectacle, home)
  const inGnome = await run('gsettings', ['get', 'org.gnome.gnome-screenshot', 'auto-save-directory'])
  return asPath(inGnome.trim().replace(/^'|'$/g, ''), home)
}

function asPath(text: string, home: string): string {
  if (text.startsWith('file:')) return fileURLToPath(text)
  return text.replace(/^(?:~|\$HOME)(?=\/|$)/, home)
}

async function isFolder(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isDirectory() ?? false
}
