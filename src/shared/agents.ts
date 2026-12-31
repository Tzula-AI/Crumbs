export type AgentApp = 'claude' | 'claude-code' | 'codex' | 'antigravity'

export const agentNames: Record<AgentApp, string> = { claude: 'Claude', 'claude-code': 'Claude Code in the terminal', codex: 'Codex', antigravity: 'Antigravity' }

export type AgentTarget = AgentApp | 'copy'

export interface SentToAgent {
  sent: number
  keptPrivate: number
}
