import { randomUUID } from 'node:crypto'
import type { SaveInput } from '@shared/types'
import type { Surface } from './surfaces'

const DEADLINE_MS = 30_000

export function readMediaIn(surface: Surface, bytes: Uint8Array, mime: string, name: string): Promise<SaveInput> {
  const request = randomUUID()
  const { ipc } = surface.window.webContents
  const { promise, resolve } = Promise.withResolvers<SaveInput>()
  const asFile = setTimeout(() => finish({ kind: 'file', bytes, name, mime }), DEADLINE_MS)
  const onAnswer = (_event: unknown, answered: string, facts: object) => { if (answered === request) finish({ ...facts, bytes } as SaveInput) }
  const finish = (input: SaveInput) => {
    clearTimeout(asFile)
    ipc.off('media:facts', onAnswer)
    resolve(input)
  }
  ipc.on('media:facts', onAnswer)
  surface.send('media:read', { request, bytes, mime, name })
  return promise
}
