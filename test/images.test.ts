import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { decodeImage } from '../src/main/images'

const { windows, drawing } = vi.hoisted(() => ({
  windows: [] as { destroy(): void }[],
  drawing: { answer: (_script: string): Promise<unknown> => Promise.resolve() }
}))

vi.mock('electron', () => ({
  nativeImage: {},
  BrowserWindow: class extends EventEmitter {
    private isGone = false
    readonly webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: () => undefined,
      executeJavaScript: (script: string) => (this.isGone ? Promise.reject(new Error('Object has been destroyed')) : drawing.answer(script))
    })
    constructor() {
      super()
      windows.push(this)
    }
    loadURL = async () => undefined
    isDestroyed = () => this.isGone
    destroy() {
      this.isGone = true
      this.emit('closed')
    }
  }
}))

const picture = (name: string) => new TextEncoder().encode(`picture ${name}`)
const drawn = { width: 40, height: 30, thumb: '', sample: '' }
let asked: string[] = []

beforeEach(() => {
  vi.useFakeTimers()
  asked = []
  drawing.answer = (script) => {
    const name = Buffer.from(/atob\("([^"]+)"\)/.exec(script)![1], 'base64').toString()
    asked.push(name)
    return name.includes('stuck') ? Promise.withResolvers().promise : Promise.resolve(drawn)
  }
})
afterEach(() => vi.useRealTimers())

test('a stuck picture fails alone, and those waiting behind it open in a new window', async () => {
  const before = decodeImage(picture('before'))
  const stuck = expect(decodeImage(picture('stuck'))).rejects.toThrow('This picture could not be opened.')
  const after = [decodeImage(picture('one')), decodeImage(picture('two'))]
  expect(await before).toMatchObject({ width: 40 })
  const windowsBefore = windows.length
  await vi.advanceTimersByTimeAsync(19_000)
  expect(asked).toEqual(['picture before', 'picture stuck'])
  await vi.advanceTimersByTimeAsync(1_000)
  await stuck
  expect(await Promise.all(after)).toMatchObject([{ width: 40 }, { width: 40 }])
  expect(windows).toHaveLength(windowsBefore + 1)
})

test('a reader that crashes fails its picture at once and is replaced', async () => {
  const stuck = expect(decodeImage(picture('stuck'))).rejects.toThrow('could not be opened')
  await vi.advanceTimersByTimeAsync(10)
  windows.at(-1)!.destroy()
  await stuck
  expect(await decodeImage(picture('next'))).toMatchObject({ width: 40 })
})
