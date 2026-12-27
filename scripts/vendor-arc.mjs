// Copies free (MIT) Arc UI source from the public registry. Usage: node scripts/vendor-arc.mjs button dialog
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
const root = join(import.meta.dirname, '../src/renderer/src/components')
const seen = new Set(), deps = new Set()
async function add(url) {
  if (seen.has(url)) return
  seen.add(url)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  const item = await res.json()
  for (const d of item.dependencies ?? []) deps.add(d)
  for (const f of item.files) {
    const target = join(root, f.target.replace('@components/', ''))
    if (!target.startsWith(root)) throw new Error(`Unexpected path ${f.target}`)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, f.content)
  }
  for (const d of item.registryDependencies ?? []) await add(d)
}
for (const name of process.argv.slice(2)) await add(`https://uiarc.dev/r/${name}.json`)
console.log(`${seen.size} items; needs: ${[...deps].join(' ')}`)
