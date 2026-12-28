import { join } from 'node:path'
import { runnerImport } from 'vite'

const root = join(import.meta.dirname, '../..')
const load = async (path) => (await runnerImport(join(root, path), { resolve: { alias: { '@shared': join(root, 'src/shared') } } })).module
const [{ openEngine }, { FakeReader }, { decodeFakePng, fakePng }] = await Promise.all(
  ['src/main/engine/engine.ts', 'test/engine/fake-reader.ts', 'test/engine/helpers.ts'].map(load)
)

const reader = new FakeReader()
reader.installed = true
reader.beforeReading = async () => {
  if (reader.looked.length < 3) return
  process.send('reading')
  await Promise.withResolvers().promise
}
const engine = await openEngine(
  {
    dir: process.argv[2],
    decodeImage: decodeFakePng,
    secrets: { encrypt: () => new Uint8Array(), decrypt: () => '' },
    onLibraryChange: () => undefined,
    onChatMessage: () => undefined,
    openInBrowser: () => undefined,
    localReader: reader
  },
  { localRestShare: 0 }
)
for (const title of ['One', 'Two', 'Three', 'Four']) await engine.save({ kind: 'image', bytes: fakePng(40, 30, [[200, 90, 40]]), title })
await engine.turnOnLocalSearch()
