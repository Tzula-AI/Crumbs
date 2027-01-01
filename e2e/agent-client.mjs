import { spawn } from 'node:child_process'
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
