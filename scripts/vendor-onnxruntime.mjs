import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const version = '1.31.1'
const integrity = 'sha512-5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw=='
const files = ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']
const target = join(import.meta.dirname, '../resources/onnxruntime')

const reply = await fetch(`https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-${version}.tgz`)
if (!reply.ok) throw new Error(`The registry answered with ${reply.status}`)
const archive = Buffer.from(await reply.arrayBuffer())
if (`sha512-${createHash('sha512').update(archive).digest('base64')}` !== integrity) throw new Error('The archive is not the expected one')

const unpacked = mkdtempSync(join(tmpdir(), 'onnxruntime-'))
try {
  writeFileSync(join(unpacked, 'archive.tgz'), archive)
  execFileSync('tar', ['xzf', 'archive.tgz', ...files.map((file) => `package/dist/${file}`)], { cwd: unpacked })
  mkdirSync(target, { recursive: true })
  for (const file of files) copyFileSync(join(unpacked, 'package/dist', file), join(target, file))
} finally {
  rmSync(unpacked, { recursive: true, force: true })
}
console.log(`onnxruntime-web ${version} is in ${target}`)
