#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSync } from 'oxc-parser'

export const MAX_CODE_LINES = 800
const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/
const NOT_OURS = /^(?:resources|src\/renderer\/src\/components\/arc)\//
const DIRECTIVE = /^\s*(?:@ts-expect-error|@vite-ignore|@vitest-environment [\w.-]+|\/\s*<reference (?:types|path|lib)="[^"]*"\s*\/>)\s*$/
const ALIASES = { '@/': 'src/renderer/src/', '@shared/': 'src/shared/' }

export const LAYERS = [
  { dir: 'src/shared/', mayUse: ['src/shared/'], node: false, electron: false, packages: false },
  { dir: 'src/renderer/vite.dev.config.ts', mayUse: ['src/'], node: true, electron: false, packages: true },
  { dir: 'src/renderer/', mayUse: ['src/renderer/', 'src/shared/'], node: false, electron: false, packages: true },
  { dir: 'src/preload/', mayUse: ['src/preload/', 'src/shared/'], node: false, electron: true, packages: false },
  { dir: 'src/main/engine/', mayUse: ['src/main/engine/', 'src/shared/'], node: true, electron: false, packages: true },
  { dir: 'src/bridge/', mayUse: ['src/bridge/', 'src/shared/'], node: true, electron: false, packages: false },
  { dir: 'src/main/', mayUse: ['src/main/', 'src/bridge/', 'src/shared/'], node: true, electron: true, packages: true },
  { dir: 'extension/', mayUse: ['extension/', 'src/shared/'], node: false, electron: false, packages: ['mediabunny'] }
]

const lineAt = (source, offset) => source.slice(0, offset).split('\n').length

export function sourceProblems(file, source) {
  const parsed = parseSync(file, source)
  if (parsed.errors.length) return [{ file, line: lineAt(source, parsed.errors[0].labels?.[0]?.start ?? 0), message: parsed.errors[0].message }]
  const comments = parsed.comments.filter(({ start }) => !(start === 0 && source.startsWith('#!')))
  return [
    ...comments.filter(({ value }) => !DIRECTIVE.test(value)).map(({ start }) => ({ file, line: lineAt(source, start), message: 'has a comment; say it with a name instead' })),
    ...sizeProblems(file, source, comments),
    ...importProblems(file, source, parsed.module)
  ]
}

function sizeProblems(file, source, comments) {
  let code = source
  for (const { start, end } of comments.toReversed()) code = code.slice(0, start) + code.slice(end)
  const lines = code.split('\n').filter((line) => line.trim()).length
  return lines > MAX_CODE_LINES ? [{ file, line: 1, message: `has ${lines} lines of code; split it to stay within ${MAX_CODE_LINES}` }] : []
}

function importProblems(file, source, { staticImports, staticExports, dynamicImports }) {
  const layer = LAYERS.find(({ dir }) => file.startsWith(dir))
  if (!layer) return []
  const imports = [
    ...staticImports.map(({ moduleRequest, start }) => ({ name: moduleRequest.value, start })),
    ...staticExports.flatMap(({ entries, start }) => entries.flatMap(({ moduleRequest }) => (moduleRequest ? [{ name: moduleRequest.value, start }] : []))),
    ...dynamicImports.map(({ moduleRequest, start }) => ({ name: /^(['"`])([^'"`$]+)\1$/.exec(source.slice(moduleRequest.start, moduleRequest.end))?.[2] ?? '', start }))
  ]
  return imports.filter(({ name }) => name).flatMap(({ name, start }) => {
    const reason = refusal(layer, file, name)
    return reason ? [{ file, line: lineAt(source, start), message: `${layer.dir} may not import ${reason}: ${name}` }] : []
  })
}

function refusal(layer, file, name) {
  const alias = Object.keys(ALIASES).find((prefix) => name.startsWith(prefix))
  if (alias || name.startsWith('.')) {
    const target = alias ? ALIASES[alias] + name.slice(alias.length) : posix.join(posix.dirname(file), name)
    return layer.mayUse.some((dir) => target.startsWith(dir)) ? '' : 'from that folder'
  }
  if (isBuiltin(name)) return layer.node ? '' : 'Node modules'
  if (name === 'electron' || name.startsWith('electron/')) return layer.electron ? '' : 'Electron'
  return layer.packages === true || (Array.isArray(layer.packages) && layer.packages.includes(name)) ? '' : 'packages'
}

export function sourceFiles(root) {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
  return listed.split('\0').filter((file) => SOURCE_FILE.test(file) && !NOT_OURS.test(file) && existsSync(join(root, file)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const files = sourceFiles(root)
  if (!files.length) throw new Error('No source files found, so nothing was checked.')
  const problems = files.flatMap((file) => sourceProblems(file, readFileSync(join(root, file), 'utf8')))
  for (const { file, line, message } of problems) console.log(`${file}:${line} ${message}`)
  console.log(`${files.length} files checked, ${problems.length} problems`)
  process.exitCode = problems.length ? 1 : 0
}
