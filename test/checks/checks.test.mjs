import { expect, test } from 'vitest'
import { countTests, switchedOff } from '../../scripts/check-tests-kept.mjs'
import { MAX_CODE_LINES, sourceProblems } from '../../scripts/check-source.mjs'
import { lockProblems, manifestProblems, packageProblems } from '../../scripts/dependency-guard.mjs'

const messages = (file, source) => sourceProblems(file, source).map(({ line, message }) => `${line} ${message}`)

test('comments are refused, but not links in text or bare directives', () => {
  expect(messages('src/main/a.ts', "const a = 1\n// why\nconst b = 'https://a.b'")).toEqual(['2 has a comment; say it with a name instead'])
  expect(messages('src/main/a.ts', '// @ts-expect-error\nconst a = 1')).toEqual([])
  expect(messages('src/main/a.ts', '// @ts-expect-error because\nconst a = 1')).toHaveLength(1)
  expect(messages('src/renderer/a.tsx', 'const a = <b>{/* gone */}</b>')).toHaveLength(1)
  expect(messages('scripts/a.mjs', '#!/usr/bin/env node\nconst a = 1')).toEqual([])
})

test('a file may hold the limit of code lines and no more, blank lines aside', () => {
  const lines = (count) => Array.from({ length: count }, (_, index) => `const a${index} = 1\n`).join('\n')
  expect(messages('src/main/a.ts', lines(MAX_CODE_LINES))).toEqual([])
  expect(messages('src/main/a.ts', lines(MAX_CODE_LINES + 1))).toHaveLength(1)
})

test.each([
  ['src/renderer/src/a.ts', "import { app } from 'electron'"],
  ['src/renderer/src/a.ts', "import { readFile } from 'node:fs'"],
  ['src/renderer/src/a.ts', "import { x } from '../../main/index'"],
  ['src/renderer/src/a.ts', "const x = import('../../main/index')"],
  ['src/main/engine/a.ts', "import { app } from 'electron'"],
  ['src/main/engine/a.ts', "export { x } from '../capture'"],
  ['src/shared/a.ts', "import type { X } from '@/app/data'"],
  ['src/preload/a.ts', "import { x } from '@/capture/dock'"],
  ['extension/src/a.ts', "import { join } from 'path'"]
])('%s may not contain %s', (file, source) => {
  expect(messages(file, source)).toHaveLength(1)
})

test.each([
  ['src/renderer/src/app/a.ts', "import type { Item } from '@shared/types'\nimport { useState } from 'react'\nimport { b } from './b'"],
  ['src/main/engine/ai/a.ts', "import { join } from 'node:path'\nimport { b } from '../b'"],
  ['src/main/connect/a.ts', "import { app } from 'electron'\nimport { b } from '../../bridge/mcp'"]
])('%s may import its own layer', (file, source) => {
  expect(messages(file, source)).toEqual([])
})

const day = 86_400_000
const now = Date.parse('2026-12-28')
const entry = (version, ageDays = 100, packageAgeDays = 900) => ({
  versions: { '1.0.0': { license: 'MIT', ...version } },
  time: { created: new Date(now - packageAgeDays * day).toISOString(), '1.0.0': new Date(now - ageDays * day).toISOString() }
})
const judge = (registryEntry, downloads = 5000) => packageProblems({ version: '1.0.0' }, registryEntry, downloads, now)

test('a package must be old enough, used, licensed and free of install scripts', () => {
  expect(judge(entry({}))).toEqual([])
  expect(judge(entry({ license: '(MIT OR Apache-2.0)' }), null)).toEqual([])
  expect(judge(entry({}, 2))).toHaveLength(1)
  expect(judge(entry({}, 10, 12))).toHaveLength(1)
  expect(judge(entry({ license: 'GPL-3.0' }))).toHaveLength(1)
  expect(judge(entry({ license: undefined }))).toHaveLength(1)
  expect(judge(entry({ scripts: { postinstall: 'node x' } }))).toHaveLength(1)
  expect(judge(entry({ deprecated: 'use y' }), 10)).toHaveLength(2)
  expect(judge({})).toEqual(['is not on the npm registry'])
})

test('versions are exact and come from the registry', () => {
  expect(manifestProblems({ dependencies: { a: '1.2.3', b: '^1.2.3', c: 'github:x/y' } })).toHaveLength(2)
  expect(lockProblems({ packages: { '': {}, 'node_modules/a': { version: '1.0.0', resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz' }, 'node_modules/b': { version: '1.0.0', resolved: 'git+ssh://x' } } })).toEqual(['b@1.0.0 does not come from the npm registry'])
})

test('counts tests and spots the ones switched off', () => {
  const source = ["test('a', () => {})", "  it('b', () => {})", "test.each([1])('c', () => {})", "test.skip('d', () => {})", "contest('e')"].join('\n')
  expect(countTests(source)).toBe(3)
  expect(switchedOff(source)).toEqual([4])
})
