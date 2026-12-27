import { contextBridge, ipcRenderer } from 'electron'
import { dataMethods, shellMethods, type Reply } from '@shared/ipc'
import type { CaptureApi, Item, CrumbsApi } from '@shared/types'

async function call(channel: string, ...args: unknown[]): Promise<unknown> {
  const reply: Reply = await ipcRenderer.invoke(channel, ...args)
  if (!reply.ok) throw new Error(reply.message)
  return reply.value
}

function listen<T>(channel: string) {
  return (cb: (value: T) => void) => {
    const handler = (_event: unknown, value: T) => cb(value)
    ipcRenderer.on(channel, handler)
    return () => void ipcRenderer.off(channel, handler)
  }
}

const remote = Object.fromEntries(
  [...dataMethods, ...shellMethods].map((name) => [name, (...args: unknown[]) => call(name, ...args)])
)

const capture: CaptureApi = {
  open: () => ipcRenderer.send('capture:open'),
  close: () => ipcRenderer.send('capture:close'),
  retakeAsArea: () => ipcRenderer.send('capture:area'),
  playingSong: () => call('capture:song') as ReturnType<CaptureApi['playingSong']>,
  submit: (input) => call('capture:submit', input) as Promise<Item>,
  dropOnButton: (input) => call('capture:drop', input) as Promise<Item>,
  moveButtonBy: (dx, dy) => ipcRenderer.send('capture:move', dx, dy),
  finishMovingButton: () => ipcRenderer.send('capture:moved'),
  openLibrary: () => ipcRenderer.send('capture:library'),
  openMenu: () => ipcRenderer.send('capture:menu'),
  onOpen: listen('capture:opened'),
  onSaved: listen('capture:saved')
}

const api = {
  ...remote,
  platform: process.platform as CrumbsApi['platform'],
  async saveFiles(files: File[], opts?: { boardId?: string; note?: string }) {
    const saved: Item[] = []
    for (const file of files) {
      if (!file.type.startsWith('image/')) throw new Error(`${file.name} is not a picture.`)
      const bytes = new Uint8Array(await file.arrayBuffer())
      saved.push((await call('save', { kind: 'image', bytes, ...opts })) as Item)
    }
    return saved
  },
  startDrag: (id: string) => ipcRenderer.send('drag', id),
  onLibraryChange: listen('library:changed'),
  onNavigateRequest: listen('library:navigate'),
  capture
} as unknown as CrumbsApi

contextBridge.exposeInMainWorld('crumbs', api)
