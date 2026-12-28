import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '..')
const out = join(root, 'out')
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))

const bundle = (entry, folder, name, format) => build({
  configFile: false, root, logLevel: 'warn', publicDir: false,
  resolve: { alias: { '@shared': join(root, 'src/shared') } },
  build: {
    outDir: join(out, folder), emptyOutDir: false, target: format === 'cjs' ? 'node22' : 'chrome126', minify: format !== 'cjs', ssr: format === 'cjs' ? join(root, entry) : undefined,
    rollupOptions: { input: join(root, entry), output: { format, entryFileNames: name } }
  }
})

for (const folder of ['bridge', 'extension', 'safari-extension']) {
  await rm(join(out, folder), { recursive: true, force: true })
  await mkdir(join(out, folder), { recursive: true })
}
await bundle('src/bridge/host.ts', 'bridge', 'host.cjs', 'cjs')
await bundle('src/bridge/agent.ts', 'bridge', 'agent.cjs', 'cjs')
await bundle('extension/src/background.ts', 'extension', 'background.js', 'iife')
await bundle('extension/src/page/index.ts', 'extension', 'page.js', 'iife')
await bundle('extension/src/panel.ts', 'extension', 'panel.js', 'iife')
await bundle('extension/src/popup.ts', 'extension', 'popup.js', 'iife')

const from = join(root, 'extension/public')
for (const name of await readdir(from)) await copyFile(join(from, name), join(out, 'extension', name))
const manifest = JSON.parse(await readFile(join(root, 'extension/manifest.json'), 'utf8'))
for (const name of await readdir(join(out, 'extension'))) await copyFile(join(out, 'extension', name), join(out, 'safari-extension', name))
await writeFile(join(out, 'extension/manifest.json'), JSON.stringify({ ...manifest, version }, null, 2))
const forSafari = JSON.parse(await readFile(join(root, 'extension/manifest.safari.json'), 'utf8'))
await writeFile(join(out, 'safari-extension/manifest.json'), JSON.stringify({ ...manifest, ...forSafari, version }, (_, value) => value ?? undefined, 2))
