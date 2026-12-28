import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { isPrivateFile, isSharedEmail, secretsIn } from '../../scripts/check-secrets.mjs'

const letters = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0'
const made = {
  'an AI service key': ['sk', 'ant', letters].join('-'),
  'a GitHub token': `ghp${'_'}${letters}`,
  'an AWS key': `AKIA${'IOSFODNN7ABCDEFG'}`,
  'a private key': ['-----BEGIN', 'OPENSSH PRIVATE KEY-----'].join(' '),
  'a password in an address': ['https://tommy', 'hunter2hunter@db.internal/x'].join(':'),
  'a private network address': ['server', 'tail1a2b', 'ts', 'net'].join('.'),
  'a password or key': `const apiKey = '${letters.slice(4, 30)}'`
}

let folder
const apart = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
const git = (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8', env: apart })
const check = (input, ...args) => spawnSync('node', ['scripts/check-secrets.mjs', ...args], { cwd: folder, input, encoding: 'utf8', env: { ...apart, HOME: folder } })
const save = (name, text) => { writeFileSync(join(folder, name), text); git('add', '-A') }
const commit = (message) => git('-c', 'core.hooksPath=none', 'commit', '-qm', message)

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'crumbs-secrets-'))
  mkdirSync(join(folder, 'scripts'))
  for (const name of ['check-secrets.mjs', 'secrets-allowed.json']) copyFileSync(join(import.meta.dirname, '../../scripts', name), join(folder, 'scripts', name))
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Someone')
  git('config', 'user.email', 'someone@users.noreply.github.com')
  git('add', '-A')
  commit('Start')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

test.each(Object.entries(made))('%s is noticed', (what, text) => {
  expect(secretsIn(`first line\n${text}`)).toMatchObject([{ line: 2, what }])
})

test('ordinary code, examples and hashes pass', () => {
  for (const text of [
    "const apiKey = 'your-key-goes-here-1234'", "token: 'sk-ant-example-000000000000000000'", 'https://user:${password}@host/', "sha256: 'ffb4672d02e3e5995f1cb3bf7308c459017014b11a4b129b2762c6872ffb2524'",
    "['100.64.0.1', false]", 'const secret = await engine.save(input)', "label: 'Password for the shared library'"
  ]) expect(secretsIn(text)).toEqual([])
})

test('words marked as private are noticed in any case, and an allowed one is not', () => {
  const [found] = secretsIn('see https://Router.Hidden.dev', { privateWords: ['router.hidden.dev'] })
  expect(found.what).toBe('something you marked as private')
  expect(secretsIn('see https://Router.Hidden.dev', { privateWords: ['router.hidden.dev'], allowed: new Set([found.fingerprint]) })).toEqual([])
})

test('files that hold secrets and personal emails are known', () => {
  for (const path of ['.env', 'app/.env.local', 'ai.local.json', 'keys/server.pem', '.ssh/id_ed25519']) expect(isPrivateFile(path)).toBe(true)
  for (const path of ['src/env.ts', 'src/key.ts', 'package.json']) expect(isPrivateFile(path)).toBe(false)
  expect([isSharedEmail('1+a@users.noreply.github.com'), isSharedEmail('someone@mail.com')]).toEqual([true, false])
})

test('a commit with a key is stopped without showing the key', () => {
  save('app.ts', `one\n${made['an AI service key']}\n`)
  const { status, stderr } = check('', '--staged')
  expect(status).toBe(1)
  expect(stderr).toContain('app.ts:2 has an AI service key')
  expect(stderr).not.toContain(letters)
  save('app.ts', 'one\n')
  expect(check('', '--staged').status).toBe(0)
})

test('a key that was deleted again still can not be pushed', () => {
  save('app.ts', made['a GitHub token'])
  commit('Oops')
  save('app.ts', 'fine')
  commit('Remove it')
  const head = git('rev-parse', 'HEAD').trim()
  const { status, stderr } = check(`refs/heads/main ${head} refs/heads/main ${'0'.repeat(40)}\n`, '--push')
  expect([status, stderr.includes('app.ts:1 has a GitHub token')]).toEqual([1, true])
})

test('private words come from the settings of this computer, and messages are read too', () => {
  mkdirSync(join(folder, '.config/Crumbs'), { recursive: true })
  writeFileSync(join(folder, '.config/Crumbs/ai.local.json'), JSON.stringify({ baseUrl: 'https://quiet.server.dev/v1' }))
  writeFileSync(join(folder, 'message'), 'Talk to quiet.server.dev')
  const { status, stderr } = check('', '--message', 'message')
  expect([status, stderr.includes('quiet.server.dev')]).toEqual([1, false])
  expect(readFileSync(join(folder, 'message'), 'utf8')).toContain('quiet')
})
