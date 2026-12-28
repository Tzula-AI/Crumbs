import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BridgePlace } from '../shared/bridge'

export function readPlace(): BridgePlace {
  return JSON.parse(readFileSync(join(process.env['CRUMBS_BRIDGE'] ?? '', 'place.json'), 'utf8')) as BridgePlace
}

export function openCrumbs({ open }: BridgePlace): void {
  const { ELECTRON_RUN_AS_NODE: _node, CRUMBS_BRIDGE: _bridge, ...inherited } = process.env
  const child = spawn(open.command, open.args, { env: { ...inherited, ...open.env }, detached: true, stdio: 'ignore' })
  child.on('error', () => {})
  child.unref()
}
