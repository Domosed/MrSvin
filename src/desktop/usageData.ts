import { useCallback, useEffect, useRef, useState } from 'react'
import { api, reportError } from './client'
import { supportsUsage, type AgentInfo, type ClaudeUsage, type Settings, type Usage, type UsageLimit } from './types'

interface StandardUsage {
  claude: ClaudeUsage
  claude2: ClaudeUsage
  codex: Usage
}

export interface AntigravityQuota {
  groups: { name: string; buckets: (UsageLimit & { label: string; window?: '5h' | 'weekly' })[] }[]
  updatedAt: string | null
  message?: string | null
}

function useUsageEndpoint<T>(url: string, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<{ data: T; at: number } | null>(null)
  const [error, setError] = useState('')
  const pending = useRef<Promise<void> | null>(null)
  const refresh = useCallback((force = false) => {
    if (!enabled) return
    if (pending.current) return pending.current
    const request = api<T>(url + (force ? '?refresh=1' : '')).then(result => {
      if (pending.current === request) { setSnapshot({ data: result, at: Date.now() }); setError('') }
    }, error => {
      if (pending.current === request) {
        setSnapshot(null)
        setError(error instanceof Error ? error.message : String(error))
      }
    }).finally(() => { if (pending.current === request) pending.current = null })
    pending.current = request
    return request
  }, [enabled, url])
  useEffect(() => {
    if (!enabled) return
    // React's development remount can cancel this microtask before it starts a request.
    let current = true
    void Promise.resolve().then(() => { if (current) void refresh() })
    const refreshVisible = () => { if (!document.hidden) void refresh() }
    window.addEventListener('focus', refreshVisible)
    const timer = window.setInterval(refreshVisible, 30000)
    return () => {
      current = false
      pending.current = null
      window.removeEventListener('focus', refreshVisible)
      clearInterval(timer)
    }
  }, [enabled, refresh])
  return { data: snapshot?.data ?? null, at: snapshot?.at ?? 0, error, refresh }
}

export function useUsage(agents: AgentInfo[], visibility: Settings['usageVisibility'], connected: boolean) {
  const [pending, setPending] = useState<NonNullable<Settings['usageVisibility']>>({})
  const providers = agents.filter(agent => supportsUsage(agent.id) && agent.available)
  const visible = (id: AgentInfo['id']) => pending[id] ?? visibility?.[id] ?? id !== 'claude2'
  const shown = providers.filter(agent => visible(agent.id))
  const antigravity = shown.find(agent => agent.id === 'antigravity')
  const base = useUsageEndpoint<StandardUsage>('/usage', connected && shown.some(item => item.id !== 'antigravity'))
  const agy = useUsageEndpoint<AntigravityQuota>('/usage/antigravity', connected && !!antigravity)
  async function toggle(id: AgentInfo['id'], checked: boolean) {
    setPending(previous => ({ ...previous, [id]: checked }))
    try { await api('/settings', { usageVisibility: { [id]: checked } }) }
    catch (error) { reportError(error) }
    finally { setPending(previous => { const next = { ...previous }; delete next[id]; return next }) }
  }
  function refresh(force = false) {
    void base.refresh()
    void agy.refresh(force)
  }
  return { usage: base.data, quota: agy.data, error: base.error, quotaError: agy.error, providers, shown, antigravity, visible, pending, toggle, refresh, checkedAt: Math.max(base.at, agy.at) }
}
