import { NOT_OPEN } from '@shared/bridge'
import { isProof, prove, type SafariPlace } from '@shared/safari'

export const isSafari = location.protocol === 'safari-web-extension:'
export const EVERY_PAGE: ChromeOrigins = { origins: isSafari ? ['http://*/*', 'https://*/*'] : ['<all_urls>'] }

const nextMessage = (socket: WebSocket) => new Promise<Record<string, unknown>>((done, fail) => {
  socket.addEventListener('message', ({ data }) => done(JSON.parse(String(data)) as Record<string, unknown>), { once: true })
  socket.addEventListener('close', () => fail(new Error(NOT_OPEN)), { once: true })
})

async function meetApp(socket: WebSocket, place: SafariPlace): Promise<void> {
  const { nonce } = await nextMessage(socket)
  const nonces = { ...place, appNonce: String(nonce), extensionNonce: crypto.randomUUID() }
  const proof = await prove({ ...nonces, side: 'extension' })
  const answer = nextMessage(socket)
  socket.send(JSON.stringify({ nonce: nonces.extensionNonce, proof }))
  if (!(await isProof({ ...nonces, side: 'app' }, (await answer).proof))) throw new Error('This is not Crumbs.')
}

export function connectSafari(): ChromePort {
  const listeners: ((message: unknown) => void)[] = []
  const leavers: (() => void)[] = []
  let socket: WebSocket | null = null
  let isOver = false
  const end = () => {
    if (isOver) return
    isOver = true
    socket?.close()
    for (const leave of leavers) leave()
  }
  const open = async () => {
    const place = await (await fetch(chrome.runtime.getURL('connection.json'), { cache: 'no-store' })).json() as SafariPlace
    socket = new WebSocket(`ws://127.0.0.1:${place.port}`)
    socket.addEventListener('close', end)
    await meetApp(socket, place)
    const hear = (message: unknown) => { for (const listener of listeners) listener(message) }
    socket.addEventListener('message', ({ data }) => hear(JSON.parse(String(data))))
    hear({ tell: 'app', with: { isOpen: true } })
  }
  open().catch(end)
  return {
    name: 'safari',
    postMessage: (message) => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)) },
    disconnect: end,
    onMessage: { addListener: (listener) => void listeners.push(listener) },
    onDisconnect: { addListener: (leave) => void leavers.push(leave) }
  }
}
