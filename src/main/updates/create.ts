import { promises as realFiles } from 'original-fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { app, net, shell } from 'electron'
import type { UpdateStatus } from '@shared/updates'
import { Updates } from '.'
import { byHand, linuxInstaller, windowsInstaller, type Installer, type Remove } from './install'
import { macInstaller } from './mac'
import { fetchFrom, github, type RequestOnce, type Source } from './source'

declare const __TEST_RELEASES__: string

const source: Source = __TEST_RELEASES__ ? { api: __TEST_RELEASES__, allows: ({ origin }) => origin === __TEST_RELEASES__ } : github

const requestOnce: RequestOnce = (address, { headers, signal }) => {
  const { promise, resolve, reject } = Promise.withResolvers<Response>()
  const request = net.request({ url: address, redirect: 'manual', cache: 'no-store', credentials: 'omit' })
  new Headers(headers).forEach((value, name) => request.setHeader(name, value))
  const stop = () => {
    request.abort()
    reject(signal?.reason)
  }
  signal?.addEventListener('abort', stop, { once: true })
  request.on('redirect', (status, _method, location) => {
    resolve(new Response(null, { status, headers: { location } }))
    request.abort()
  })
  request.on('response', (reply) => {
    const sent = Object.entries(reply.headers).map(([name, value]): [string, string] => [name, [value].flat().join(', ')])
    resolve(new Response(Readable.toWeb(reply as unknown as Readable) as ReadableStream, { status: reply.statusCode, headers: sent }))
  })
  request.on('error', reject)
  if (signal?.aborted) stop()
  else request.end()
  return promise
}

const remove: Remove = (path) => realFiles.rm(path, { recursive: true, force: true })

function installerHere(): Installer {
  if (!app.isPackaged) return byHand('This copy of Crumbs runs from its source, so it can not replace itself.')
  if (process.platform === 'darwin') return macInstaller(process.execPath, remove)
  return process.platform === 'win32' ? windowsInstaller(process.execPath) : linuxInstaller(process.execPath, remove)
}

export function createUpdates(changed: (status: UpdateStatus) => void): Updates {
  return new Updates({
    dir: join(app.getPath('userData'), 'updates'),
    api: source.api,
    currentVersion: app.getVersion(),
    computer: { platform: process.platform, arch: process.arch, isTranslated: app.runningUnderARM64Translation },
    checksByItself: app.isPackaged,
    fetcher: fetchFrom(source, requestOnce),
    installer: installerHere(),
    remove,
    changed,
    showFile: (path) => shell.showItemInFolder(path),
    quit: () => app.quit()
  })
}
