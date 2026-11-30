import type { ThemePreference } from '../../desktop/service/appearance.mjs'

export type AgentId = 'codex' | 'claude' | 'claude2' | 'antigravity' | 'opencode' | 'kimi' | 'shell'
export const supportsUsage = (id: AgentId) => ['claude', 'claude2', 'codex', 'antigravity'].includes(id)
export const isClaude = (agent: AgentId) => agent === 'claude' || agent === 'claude2'
export type Effort = 'medium' | 'high' | 'xhigh' | 'max'
export interface AgentInfo { id: AgentId; label: string; color: string; available: boolean; subscription: boolean }
export interface ChatSession {
  id: string; name: string; agent: AgentId; cwd: string; bypass: boolean
  /** The footer menu can also choose low for a Claude chat. */
  effort?: Effort | 'low'
  /** The model chosen in the chat footer; the CLI's default when absent. */
  model?: string
  status: 'starting' | 'running' | 'stopped' | 'exited'; createdAt: string
  lastOutputAt: string | null; lastInputAt: string | null; nativeId: string | null
  attention: boolean; cols: number; rows: number; exitCode?: number | null
  activity: 'idle' | 'working' | 'waiting'; unread: boolean; completionVersion: number
  waitingFor?: 'question' | 'permission' | null
  tabOrder: number; tabColor: string | null; group: string | null
  open: boolean; pinned: boolean; updatedAt: string; preview?: string; hasConversation?: boolean; restoreError?: string | null
  handoffSnooze?: { never?: boolean; until?: string } | null
  contextUsage?: ContextUsage
}
export interface ContextUsage {
  usedTokens: number | null; limitTokens: number | null; source: AgentId
  updatedAt: string | null; reason: 'waiting' | 'compacted' | 'unavailable'
}
export interface UsageLimit { usedPercentage: number; resetsAt: number | null; reset: boolean }
export interface Usage { available: boolean; fiveHour: UsageLimit | null; sevenDay: UsageLimit | null; spendLimit: UsageLimit | null; updatedAt: string | null }
export interface ClaudeUsage extends Usage { enabled: boolean; customStatusLine: boolean }
export interface ContextCategory { name: string; tokens: number | null; percent: number | null; deferred: boolean }
export interface ContextList { title: string; items: { name: string; detail: string | null; tokens: number | null }[] }
export interface ContextBreakdown { model: string | null; used: number | null; window: number | null; percent: number | null; categories: ContextCategory[]; lists: ContextList[]; at: string | null }
export interface ContextTotal { used: number | null; window: number | null; percent: number | null; source: 'status-line' | 'transcript' | 'codex'; at: string | null; compacted?: boolean }
export interface ChatContext { supported: boolean; total: ContextTotal | null; breakdown: ContextBreakdown | null; refreshable: boolean }
export interface RecentProject { path: string; name: string; sources: ('workspace' | 'mrmak' | 'claude' | 'codex')[]; pinned: boolean; lastUsedAt: string | null }
export interface Handoff { status: 'summarizing' | 'opening' | 'done' | 'failed'; error?: string | null; sessionId?: string | null; file?: string | null; at: string }
export interface Notice { id: string; sessionId: string; name: string; kind: string; text: string; at: string }
export interface Operation { id: string; text: string; status: string; result?: string; at: string; images?: string[] }
export interface Settings { usageVisibility?: Partial<Record<AgentId, boolean>>; defaultAgent: AgentId; transcribeProvider?: 'local' | 'openai' | 'openrouter' | 'off'; defaultBypass: boolean; defaultEffort?: Effort; terminalFontSize?: number; terminalAppearance?: 'focus' | 'original'; workspaceTheme?: ThemePreference; chatTheme?: ThemePreference; workspaceRoute?: string | null; selectedId?: string | null; coordinatorEffort?: 'medium' | 'high'; voiceName?: string; voiceStyle?: string; handoffAfter?: number; handoffAt?: number; terminalOptionMeta?: boolean; chatSound?: boolean; chatSoundVolume?: number; defaultModels?: Partial<Record<AgentId, string>>; collapsedGroups?: string[]; groupColors?: Record<string, string>; systemEvents?: SystemEventsMode }
export type SystemEventsMode = 'full' | 'compact' | 'hidden'
export interface VoiceOwner { clientId: string; surface: 'chats' | 'workspace' }
export interface FileEntry { name: string; path: string; directory: boolean; size: number; modifiedAt: string | null }
export interface Folder { path: string; parent: string; entries: FileEntry[]; truncated: boolean; mode: string }
export interface FolderMapData { path: string; name: string; parent: string; size: number; complete: boolean; children: { name: string; path: string; directory: boolean; size: number; files: number }[] }
export interface Preview { path: string; name: string; size: number; kind: 'document' | 'image' | 'video' | 'audio' | 'text' | 'unsupported' | 'diff' | 'map'; url?: string; text?: string; revision?: string; reason?: string; map?: FolderMapData }
export interface DesktopState {
  ready: boolean; connected: boolean; error: string | null; repo: string; contentBase: string
  agents: AgentInfo[]; sessions: ChatSession[]; selectedId: string | null; notices: Notice[]
  settings: Settings; coordinator: string; voice: { configured: boolean; owner: VoiceOwner | null }
  operations: Operation[]; preview: Preview | null
  voiceHistory: { id: string; at: string; captions: { role: 'user' | 'assistant'; text: string; start: number; end: number }[] }[]
}
export interface ServiceEvent {
  type: string; id?: string; data?: string; sequence?: number; session?: ChatSession; sessions?: ChatSession[]
  selectedId?: string; sessionId?: string; state?: string; error?: string; notice?: Notice
  operation?: Operation; settings?: Settings; owner?: VoiceOwner | null; window?: string; route?: string; preview?: Preview; handoff?: Handoff
}
