export type AgentApp = 'claude' | 'claude-code' | 'codex'

export const agentNames: Record<AgentApp, string> = { claude: 'Claude', 'claude-code': 'Claude Code in the terminal', codex: 'Codex' }

export type AgentTarget = AgentApp | 'copy'

export interface SentToAgent {
  sent: number
  keptPrivate: number
}
