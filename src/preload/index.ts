import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { CaptureApi } from '@shared/capture'
import { connectMethods, dataMethods, markupMethods, shellMethods, type Reply } from '@shared/ipc'
import type { CrumbsApi, Item } from '@shared/types'
import { updateMethods } from '@shared/updates'
import { readFile } from './read-file'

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

const tell = (channel: string) => (...args: unknown[]): void => {
  ipcRenderer.send(channel, ...args)
}
const ask = (channel: string) => (...args: unknown[]) => call(channel, ...args) as Promise<never>

const remote = Object.fromEntries([...dataMethods, ...shellMethods, ...markupMethods, ...connectMethods, ...updateMethods].map((name) => [name, ask(name)]))

async function withFolderFiles(files: File[]): Promise<File[]> {
  const found = await Promise.all(files.map(async (file) => {
    const path = webUtils.getPathForFile(file)
    const inside = path && (await call('folder:list', path)) as string[] | null
    if (!inside) return [file]
    return Promise.all(inside.map(async (inner) => {
      const { bytes, name, mime } = (await call('folder:read', inner)) as { bytes: Uint8Array<ArrayBuffer>; name: string; mime: string }
      return new File([bytes], name, { type: mime })
    }))
  }))
  return found.flat()
}

const capture: CaptureApi = {
  open: tell('capture:open'),
  setGlass: tell('surface:glass'),
  showProblem: tell('capture:problem'),
  overlay: {
    onOpen: listen('overlay:open'),
    onExtras: listen('overlay:extras'),
    onFreeze: listen('overlay:freeze'),
    onPartsReady: listen('overlay:parts-ready'),
    onRemoved: listen('overlay:removed'),
    onFlight: listen('overlay:flight'),
    onTaken: listen('overlay:taken'),
    onRecording: listen('overlay:recording'),
    onClear: listen('overlay:clear'),
    partsAt: ask('overlay:parts'),
    outlined: tell('overlay:outlined'),
    picture: ask('overlay:picture'),
    setFrozen: tell('overlay:frozen'),
    save: tell('overlay:save'),
    saveDropped: tell('overlay:dropped'),
    saveFiles: async (files) => ipcRenderer.send('overlay:dropped', await Promise.all((await withFolderFiles(files)).map(readFile))),
    record: tell('overlay:record'),
    repeatLastArea: tell('overlay:repeat'),
    undoLastSave: tell('overlay:undo'),
    setLettersShown: tell('overlay:letters'),
    finishPages: tell('capture:finish-pages'),
    close: tell('overlay:close')
  },
  dock: {
    onView: listen('dock:view'),
    onWords: listen('dock:words'),
    onCopied: listen('dock:copied'),
    onCanMark: listen('dock:can-mark'),
    onOfferExtension: listen('dock:offer-extension'),
    onRecord: listen('dock:record'),
    onStopRecording: listen('dock:stop-recording'),
    setSolidAreas: tell('dock:solid'),
    setPointerOverSolid: tell('dock:over-solid'),
    recordingStarted: tell('dock:recording-started'),
    recorded: tell('dock:recorded'),
    recordingFailed: tell('dock:recording-failed'),
    cancelRecording: tell('dock:cancel-recording'),
    hideRecorder: tell('dock:hide-recorder'),
    changeDraft: tell('dock:draft'),
    closeNote: tell('dock:close-note'),
    undoSave: tell('dock:undo'),
    openSettings: tell('dock:settings'),
    openSavedItem: tell('dock:open-item'),
    markUp: tell('dock:mark-up'),
    finishPages: tell('capture:finish-pages'),
    dismiss: tell('dock:dismiss')
  },
  button: {
    save: ask('button:save'),
    dragEntered: tell('button:drag-entered'),
    moveBy: tell('button:move'),
    finishMoving: tell('button:moved'),
    openMenu: tell('button:menu')
  }
}

const api = {
  ...remote,
  platform: process.platform as CrumbsApi['platform'],
  async saveFiles(files: File[], opts?: { boardId?: string; note?: string }) {
    const saved: Item[] = []
    for (const file of await withFolderFiles(files)) saved.push((await call('save', { ...(await readFile(file)), ...opts })) as Item)
    return saved
  },
  startDrag: tell('drag'),
  setMarksUnsaved: tell('library:marks-unsaved'),
  onLibraryChange: listen('library:changed'),
  onChatMessage: listen('library:chat'),
  onShortcutProblemsChange: listen('shortcuts:problems'),
  onLeaving(save: () => Promise<boolean>) {
    const handler = () => void save().then((isSaved) => ipcRenderer.send('library:left', isSaved), () => ipcRenderer.send('library:left', false))
    ipcRenderer.on('library:leaving', handler)
    return () => void ipcRenderer.off('library:leaving', handler)
  },
  onNavigateRequest: listen('library:navigate'),
  onExtensionChange: listen('extension:changed'),
  onUpdateChange: listen('update:changed'),
  capture
} as unknown as CrumbsApi

ipcRenderer.on('surface:look', (_event, look: string) => { document.documentElement.dataset.look = look })
ipcRenderer.on('media:read', (_event, { request, bytes, mime, name }: { request: string; bytes: Uint8Array<ArrayBuffer>; mime: string; name: string }) => {
  void readFile(new File([bytes], name, { type: mime })).then((input) => ipcRenderer.send('media:facts', request, { ...input, bytes: null }))
})

contextBridge.exposeInMainWorld('crumbs', api)
