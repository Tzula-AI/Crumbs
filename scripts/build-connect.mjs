import { existsSync } from 'node:fs'
import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { filesThatDiffer, isSigned, listXpi, packXpi } from './xpi.mjs'

const root = resolve(import.meta.dirname, '..')
const out = join(root, 'out')
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))

const bundle = (entry, folder, name, format) => build({
  configFile: false, root, logLevel: 'warn', publicDir: false,
  resolve: { alias: { '@shared': join(root, 'src/shared') } },
  build: {
    outDir: join(out, folder), emptyOutDir: false, target: format === 'cjs' ? 'node22' : ['chrome126', 'firefox140'], minify: format !== 'cjs', ssr: format === 'cjs' ? join(root, entry) : undefined,
    rollupOptions: { input: join(root, entry), output: { format, entryFileNames: name } }
  }
})

for (const folder of ['bridge', 'extension', 'extension-firefox', 'extension-safari', 'firefox']) {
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
const readJson = async (path) => JSON.parse(await readFile(join(root, path), 'utf8'))
const manifest = { ...(await readJson('extension/manifest.json')), version }
const writeManifest = (folder, facts) => writeFile(join(out, folder, 'manifest.json'), JSON.stringify(facts, null, 2))
for (const kind of ['firefox', 'safari']) await cp(join(out, 'extension'), join(out, `extension-${kind}`), { recursive: true })
await writeManifest('extension', manifest)
for (const kind of ['firefox', 'safari']) await writeManifest(`extension-${kind}`, Object.fromEntries(Object.entries({ ...manifest, ...(await readJson(`extension/${kind}.json`)) }).filter(([, value]) => value !== null)))

const firefox = join(out, 'extension-firefox')
const names = await readdir(firefox)
const unsigned = packXpi(await Promise.all(names.map(async (name) => ({ name, bytes: await readFile(join(firefox, name)) }))))
await writeFile(join(out, 'firefox/crumbs.xpi'), unsigned)

const signedPath = join(root, 'resources/firefox/crumbs-signed.xpi')
if (existsSync(signedPath)) {
  const entries = listXpi(await readFile(signedPath))
  if (!isSigned(entries)) throw new Error('resources/firefox/crumbs-signed.xpi is not signed by Mozilla. See docs/extension-signing.md.')
  const changed = filesThatDiffer(entries, listXpi(unsigned))
  if (changed.length) console.warn(`The signed Firefox extension is older than this code (${changed.join(', ')}). Sign it again: docs/extension-signing.md.`)
  await copyFile(signedPath, join(out, 'firefox/crumbs-signed.xpi'))
}
