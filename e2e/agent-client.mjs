import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

export function openAgent(userData, env) {
  const child = spawn(join(userData, 'bridge', 'crumbs-agent'), [], { env })
  const waiting = new Map()
  let count = 0
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    waiting.get(message.id)?.(message)
  })
  const ask = (method, params) => new Promise((answer) => {
    waiting.set(++count, answer)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: count, method, params })}\n`)
  })
  return {
    stop: () => child.kill(),
    start: () => ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'codex', version: '1' } }),
    async call(name, args) {
      const { result } = await ask('tools/call', { name, arguments: args })
      return {
        words: result.content.filter(({ type }) => type === 'text').map(({ text }) => text).join('\n'),
        pictures: result.content.filter(({ type }) => type === 'image').map(({ data }) => Buffer.from(data, 'base64'))
      }
    }
  }
}

export async function askBridge(userData, question, until) {
  const { socket: path } = JSON.parse(await readFile(join(userData, 'bridge', 'place.json'), 'utf8'))
  const socket = connect(path)
  const send = (message) => {
    const body = Buffer.from(JSON.stringify(message))
    const length = Buffer.alloc(4)
    length.writeUInt32LE(body.length)
    socket.write(Buffer.concat([length, body]))
  }
  let held = Buffer.alloc(0)
  const answers = new Map()
  socket.on('data', (bytes) => {
    held = Buffer.concat([held, bytes])
    while (held.length >= 4 && held.length >= 4 + held.readUInt32LE()) {
      const end = 4 + held.readUInt32LE()
      const message = JSON.parse(held.subarray(4, end))
      if ('ok' in message) answers.set(message.id, message.value)
      held = held.subarray(end)
    }
  })
  send({ id: 1, ask: 'hello', with: { role: 'extension', browser: 'Test', canReadPages: false } })
  await until('the extension let in', () => answers.has(1))
  send({ id: 2, ask: question })
  await until('the answer', () => answers.has(2))
  socket.end()
  return answers.get(2)
}
