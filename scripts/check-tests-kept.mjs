#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const TEST_FILE = /^(?:test|scripts)\/.*\.test\.[cm]?[jt]sx?$/
const TEST_CASE = /^\s*(?:it|test)(?:\.(?:each|concurrent))*\s*[(`]/
const SWITCHED_OFF = /^\s*(?:describe|it|test)\.(?:only|skip|todo)\b/

export const countTests = (source) => source.split('\n').filter((line) => TEST_CASE.test(line)).length
export const switchedOff = (source) => source.split('\n').flatMap((line, index) => (SWITCHED_OFF.test(line) ? [index + 1] : []))

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 26 })

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = git('merge-base', process.argv[2] ?? 'origin/main', 'HEAD').trim()
  const sources = (ref) => git('ls-tree', '-r', '--name-only', ref).split('\n').filter((file) => TEST_FILE.test(file)).map((file) => ({ file, source: git('show', `${ref}:${file}`) }))
  const total = (files) => files.reduce((sum, { source }) => sum + countTests(source), 0)
  const now = sources('HEAD')
  const before = total(sources(base))
  const after = total(now)
  const problems = [
    ...now.flatMap(({ file, source }) => switchedOff(source).map((line) => `${file}:${line} switches a test off or runs only one`)),
    ...(after < before ? [`Tests went down from ${before} to ${after}. If that is right, say why with "Tests-removed: reason" in the commit message.`] : [])
  ]
  const isExplained = /^Tests-removed: \S/m.test(git('log', '--format=%B', `${base}..HEAD`))
  const open = isExplained ? problems.filter((problem) => !problem.startsWith('Tests went down')) : problems
  for (const problem of open) console.log(problem)
  console.log(`${before} tests before, ${after} now, ${open.length} problems`)
  process.exitCode = open.length ? 1 : 0
}
