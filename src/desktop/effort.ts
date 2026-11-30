import type { AgentId, Effort } from './types'

// Agents whose CLI takes a reasoning effort at launch. Preserve the existing default.
export const effortAgents: AgentId[] = ['codex', 'claude', 'claude2', 'antigravity']
export const defaultEffort: Effort = 'xhigh'
export const efforts: [Effort, string][] = [['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']]
