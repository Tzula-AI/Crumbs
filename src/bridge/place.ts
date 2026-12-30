import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENT_BACKGROUND, type BridgePlace } from '../shared/bridge'

export function readPlace(): BridgePlace {
  return JSON.parse(readFileSync(join(process.env['CRUMBS_BRIDGE'] ?? '', 'place.json'), 'utf8')) as BridgePlace
}

export function openCrumbs({ open }: BridgePlace, caller?: 'agent'): void {
  const { ELECTRON_RUN_AS_NODE: _node, CRUMBS_BRIDGE: _bridge, ...inherited } = process.env
  const args = caller !== 'agent' ? open.args : open.command === '/usr/bin/open'
    ? ['-g', ...open.args, '--args', AGENT_BACKGROUND] : [...open.args, AGENT_BACKGROUND]
  const child = spawn(open.command, args, { env: { ...inherited, ...open.env }, detached: true, stdio: 'ignore' })
  child.on('error', () => {})
  child.unref()
}
