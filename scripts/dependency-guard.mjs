#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const POLICY = {
  minVersionAgeDays: 7,
  minPackageAgeDays: 30,
  minWeeklyDownloads: 1000,
  installScripts: ['preinstall', 'install', 'postinstall'],
  licences: new Set(['MIT', 'MIT-0', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'Unlicense', 'CC0-1.0', 'BlueOak-1.0.0', 'Python-2.0', 'MPL-2.0', 'OFL-1.1'])
}
const REGISTRY = 'https://registry.npmjs.org/'
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/
const DAY_MS = 86_400_000

export function lockedPackages(lock) {
  return new Map(Object.entries(lock.packages).filter(([path]) => path).map(([path, entry]) => {
    const name = entry.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
    return [`${name}@${entry.version}`, { name, version: entry.version, resolved: entry.resolved ?? '' }]
  }))
}

export function manifestProblems(manifest) {
  return ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((field) =>
    Object.entries(manifest[field] ?? {}).filter(([, wanted]) => !EXACT_VERSION.test(wanted)).map(([name, wanted]) => `package.json ${name}: "${wanted}" is not one exact registry version`))
}

export function lockProblems(lock) {
  return [...lockedPackages(lock)].filter(([, { resolved }]) => !resolved.startsWith(REGISTRY)).map(([id]) => `${id} does not come from the npm registry`)
}

export function packageProblems({ version }, registryEntry, weeklyDownloads, now = Date.now()) {
  const manifest = registryEntry.versions?.[version]
  const publishedAt = registryEntry.time?.[version]
  if (!manifest || !publishedAt) return ['is not on the npm registry']
  const age = (time) => (now - Date.parse(time)) / DAY_MS
  const scripts = POLICY.installScripts.filter((name) => manifest.scripts?.[name])
  const licence = manifest.license?.type ?? manifest.license ?? 'none'
  const isAllowed = String(licence).replace(/[()]/g, ' ').trim().split(/\s+(?:OR|AND)\s+/).every((name) => POLICY.licences.has(name.trim()))
  return [
    age(publishedAt) < POLICY.minVersionAgeDays && `was published less than ${POLICY.minVersionAgeDays} days ago`,
    age(registryEntry.time.created) < POLICY.minPackageAgeDays && `is a package younger than ${POLICY.minPackageAgeDays} days`,
    scripts.length && `runs an install script (${scripts.join(', ')})`,
    manifest.deprecated && `is deprecated: ${manifest.deprecated}`,
    !isAllowed && `has a licence that needs a look: ${licence}`,
    weeklyDownloads !== null && weeklyDownloads < POLICY.minWeeklyDownloads && `has only ${weeklyDownloads} downloads a week`
  ].filter(Boolean)
}

async function readJson(url, tries = 4) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url)
    if (response.ok) return response.json()
    if ((response.status !== 429 && response.status < 500) || attempt === tries) throw new Error(`${url} answered ${response.status}`)
    await new Promise((done) => setTimeout(done, 1000 * 2 ** attempt))
  }
}

async function inspect(added) {
  const problems = []
  const queue = [...added]
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      const [id, entry] = next
      const [registryEntry, downloads] = await Promise.all([
        readJson(REGISTRY + entry.name.replace('/', '%2f')),
        readJson(`https://api.npmjs.org/downloads/point/last-week/${entry.name}`).then((reply) => reply.downloads, () => null)
      ])
      problems.push(...packageProblems(entry, registryEntry, downloads).map((problem) => `${id} ${problem}`))
    }
  }))
  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[2] ?? 'origin/main'
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  const before = lockedPackages(JSON.parse(execFileSync('git', ['show', `${base}:package-lock.json`], { encoding: 'utf8', maxBuffer: 1 << 26 })))
  const added = [...lockedPackages(lock)].filter(([id]) => !before.has(id))
  const problems = [...manifestProblems(JSON.parse(readFileSync('package.json', 'utf8'))), ...lockProblems(lock), ...(await inspect(added))]
  for (const problem of problems.sort()) console.log(problem)
  console.log(`${added.length} packages added since ${base}, ${problems.length} problems`)
  process.exitCode = problems.length ? 1 : 0
}
