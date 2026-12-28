#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const NOTHING = /^0+$/
const LARGEST_FILE = 15 * 1024 * 1024
const NOT_READ = /^(?:package-lock\.json|resources\/onnxruntime\/)|\.(?:png|gif|mp4|webm|mp3|wasm|woff2?|node|ico|icns)$/
const PRIVATE_FILES = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.json)?|[^/]*\.(?:pem|key|p8|p12|pfx|jks|keystore|mobileprovision|local\.json|sqlite3?|db))$/i
const PLACEHOLDER = /example|placeholder|your[-_ ]|fake|dummy|sample|xxxx|\.\.\.|\*\*\*|\$\{|<[a-z]/i
const SHARED_EMAIL = /@users\.noreply\.github\.com$|^noreply@github\.com$/i

export const RULES = [
  ['a private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----/g],
  ['an AWS key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['a GitHub token', /\b(?:gh[oprsu]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/g],
  ['an AI service key', /\bsk-(?:ant-|or-|proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g],
  ['a Google key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['a Slack token', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}|hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g],
  ['a payment key', /\b[rs]k_live_[A-Za-z0-9]{16,}/g],
  ['a package registry token', /\b(?:npm_[A-Za-z0-9]{36}|hf_[A-Za-z0-9]{30,}|glpat-[A-Za-z0-9_-]{20,})\b/g],
  ['a sign-in token', /\beyJ[A-Za-z0-9_-]{16,}\.eyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g],
  ['a password in an address', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"`]+:[^\s/@'"`]{6,}@[\w.-]+/gi],
  ['a private network address', /\b[\w-]+\.[\w-]+\.ts\.net\b|\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.(?!0\.)\d{1,3}\.\d{1,3}\b/g]
]
const ASSIGNED = /\b[\w-]*(?:api[_-]?key|secret|passw(?:or)?d|access[_-]?token|auth[_-]?token|private[_-]?key)[\w-]*["']?\s*[:=]\s*["'`]([^"'`\s]{16,})["'`]/gi

export const fingerprint = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)

function isRandom(text) {
  const counts = Map.groupBy(text, (letter) => letter)
  const bits = [...counts.values()].reduce((sum, { length }) => sum - (length / text.length) * Math.log2(length / text.length), 0)
  return bits > 3.4 && /\d/.test(text) && /[a-z]/i.test(text)
}

export function secretsIn(text, { privateWords = [], allowed = new Set() } = {}) {
  const found = []
  text.split('\n').forEach((line, index) => {
    const add = (what, match) => { if (!allowed.has(fingerprint(match))) found.push({ line: index + 1, what, fingerprint: fingerprint(match) }) }
    for (const word of privateWords) if (line.toLowerCase().includes(word.toLowerCase())) add('something you marked as private', word)
    for (const [what, pattern] of RULES) for (const [match] of line.matchAll(pattern)) if (!PLACEHOLDER.test(match)) add(what, match)
    for (const [, value] of line.matchAll(ASSIGNED)) if (!PLACEHOLDER.test(value) && isRandom(value)) add('a password or key', value)
  })
  return found
}

export const isPrivateFile = (path) => PRIVATE_FILES.test(path)
export const isSharedEmail = (email) => SHARED_EMAIL.test(email)

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })

function wordsOfThisComputer() {
  const words = [`/home/${userInfo().username}/`, `/Users/${userInfo().username}/`]
  const settings = join(homedir(), '.config/Crumbs/ai.local.json')
  if (existsSync(settings)) {
    const values = Object.values(JSON.parse(readFileSync(settings, 'utf8'))).filter((value) => typeof value === 'string')
    words.push(...values.flatMap((value) => (URL.canParse(value) ? [new URL(value).hostname] : value.length >= 16 && !value.includes('/') ? [value] : [])))
  }
  const list = join(homedir(), '.config/Crumbs/private-words.txt')
  if (existsSync(list)) words.push(...readFileSync(list, 'utf8').split('\n').map((line) => line.trim()).filter((line) => line.length > 3))
  return [...new Set(words)].filter((word) => !['localhost', '127.0.0.1'].includes(word))
}

function addedLines(diff) {
  const files = []
  for (const part of diff.split(/^diff --git .*$/m).slice(1)) {
    const path = /^\+\+\+ b\/(.*)$/m.exec(part)?.[1]
    if (!path) continue
    let line = 0
    const lines = []
    for (const row of part.slice(part.indexOf('\n@@')).split('\n')) {
      const start = /^@@ -\S+ \+(\d+)/.exec(row)
      if (start) line = Number(start[1])
      else if (row.startsWith('+')) lines.push([line++, row.slice(1)])
    }
    files.push({ path, lines })
  }
  return files
}

function problemsOfDiff(diff, options) {
  return addedLines(diff).filter(({ path }) => !NOT_READ.test(path)).flatMap(({ path, lines }) =>
    secretsIn(lines.map(([, text]) => text).join('\n'), options).map(({ line, what, fingerprint: print }) => `${path}:${lines[line - 1][0]} has ${what} (${print})`))
}

function problemsOfFiles(names, sizeOf, { allowed }) {
  return names.filter(Boolean).flatMap((path) => [
    isPrivateFile(path) && !allowed.has(fingerprint(path)) && `${path} is a kind of file that holds secrets (${fingerprint(path)})`,
    sizeOf(path) > LARGEST_FILE && `${path} is larger than 15 MB`
  ].filter(Boolean))
}

const problemsOfEmails = (emails, where) => [...new Set(emails)].filter((email) => !isSharedEmail(email)).map(() => `${where} would show a personal email address. Use the noreply address from GitHub: git config user.email`)
const DIFF = ['--no-color', '--no-ext-diff', '--unified=0', '--no-renames', '--diff-filter=ACMT']

function stagedProblems(options) {
  const emails = ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].map((name) => /<([^>]*)>/.exec(git('var', name))[1])
  const names = git('diff', '--cached', '--name-only', '-z', '--diff-filter=ACMT').split('\0')
  return [
    ...problemsOfFiles(names, (path) => Number(git('cat-file', '-s', `:${path}`)), options),
    ...problemsOfDiff(git('diff', '--cached', ...DIFF), options),
    ...problemsOfEmails(emails, 'This commit')
  ]
}

function commitProblems(commit, options) {
  const short = commit.slice(0, 8)
  const [emails, message] = [git('show', '-s', '--format=%ae%n%ce', commit).trim().split('\n'), git('show', '-s', '--format=%B', commit)]
  const names = git('diff-tree', '-r', '--root', '--no-commit-id', '--name-only', '-z', '--diff-filter=ACMT', '-m', commit).split('\0')
  return [
    ...problemsOfFiles([...new Set(names)], (path) => Number(git('cat-file', '-s', `${commit}:${path}`)), options),
    ...problemsOfDiff(git('show', '-m', '--format=', ...DIFF, commit), options),
    ...secretsIn(message, options).map(({ what }) => `the message has ${what}`),
    ...(options.ignoresEmails ? [] : problemsOfEmails(emails, 'it'))
  ].map((problem) => `${short}: ${problem}`)
}

function outgoing(updates) {
  return [...new Set(updates.split('\n').filter(Boolean).flatMap((update) => {
    const [, local, , remote] = update.split(' ')
    if (NOTHING.test(local)) return []
    const isKnown = !NOTHING.test(remote) && (() => { try { return !!git('cat-file', '-t', remote) } catch { return false } })()
    return git('rev-list', local, ...(isKnown ? [`^${remote}`] : ['--not', '--remotes'])).split('\n').filter(Boolean)
  }))]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, value] = process.argv.slice(2)
  const list = join(import.meta.dirname, 'secrets-allowed.json')
  const options = { privateWords: wordsOfThisComputer(), allowed: new Set(Object.keys(JSON.parse(readFileSync(list, 'utf8')))) }
  const problems = mode === '--staged' ? stagedProblems(options)
    : mode === '--message' ? secretsIn(readFileSync(value, 'utf8').replace(/^#.*$/gm, ''), options).map(({ what }) => `The commit message has ${what}`)
    : mode === '--push' ? outgoing(readFileSync(0, 'utf8')).flatMap((commit) => commitProblems(commit, options))
    : mode === '--range' ? git('rev-list', value).split('\n').filter(Boolean).flatMap((commit) => commitProblems(commit, { ...options, ignoresEmails: true }))
    : ['Use --staged, --message <file>, --push or --range <commits>']
  for (const problem of problems) console.error(problem)
  if (problems.length) {
    console.error(`\nStopped: ${problems.length} possible ${problems.length === 1 ? 'leak' : 'leaks'}. The values are not shown here on purpose.`)
    console.error('Remove them, and replace any real key, since it may already be known. A commit that is already made has to be rewritten, deleting the line later is not enough.')
    console.error('Only if it is certainly not a secret: add the code in brackets with a reason to scripts/secrets-allowed.json.')
  }
  process.exit(problems.length ? 1 : 0)
}
