import { useCallback, useEffect, useRef, useState } from 'react'
import { api, openWebLink, reportError } from './client'
import { Icon } from './Icons'
import type { AgentInfo, ClaudeUsage, Settings, Usage, UsageLimit } from './types'
import { supportsUsage } from './types'
import './usage.css'

interface AntigravityQuota {
  groups: { name: string; buckets: (UsageLimit & { label: string })[] }[]
  updatedAt: string | null
  message?: string | null
}

function resets(limit: UsageLimit, agent: string, now: number) {
  if (agent === 'Antigravity') {
    if (!limit.resetsAt) return 'Reset time unavailable'
    if (limit.resetsAt * 1000 <= now) return 'Reset time reached · refresh usage'
  }
  if (limit.reset || !limit.resetsAt) return `Reset · updates after the next ${agent} reply`
  const minutes = Math.max(1, Math.round((limit.resetsAt * 1000 - now) / 60000))
  if (minutes >= 24 * 60) return `Resets ${new Date(limit.resetsAt * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
  return `Resets in ${minutes >= 60 ? `${Math.floor(minutes / 60)} h ` : ''}${minutes % 60} min`
}

function updated(at: string, now: number) {
  const minutes = Math.floor((now - Date.parse(at)) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`
  return new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// Codex itself (/status, chatgpt.com) shows how much is left, so its meters show both figures.
function Meter({ label, limit, agent, now, remaining }: { label: string; limit: UsageLimit; agent: string; now: number; remaining: boolean }) {
  const used = Math.round(limit.usedPercentage)
  return <div className={`usage-meter ${used >= 95 ? 'high' : used >= 80 ? 'warn' : ''}`}>
    <div className="usage-meter-label"><span>{label}</span><strong>{remaining ? <>{used}% used<span className="usage-left"> · {Math.max(0, 100 - used)}% left</span></> : `${used}%`}</strong></div>
    <div className="usage-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, used)}><i style={{ width: `${Math.min(100, used)}%` }} /></div>
    <small>{resets(limit, agent, now)}</small>
  </div>
}

function Provider({ name, color, usage, weekly, empty, site, url, now, remaining = false }: { name: string; color: string; usage: Usage; weekly: string; empty: string; site: string; url: string; now: number; remaining?: boolean }) {
  const meters: [string, UsageLimit | null][] = [['Current session · 5 h', usage.fiveHour], [weekly, usage.sevenDay], ['Spend limit', usage.spendLimit]]
  return <div className="usage-provider" role="group" aria-label={`${name} usage`}>
    <h3><span style={{ color }}>{name}</span>{usage.updatedAt && <small>Updated {updated(usage.updatedAt, now)}</small>}</h3>
    {usage.available ? meters.map(([label, limit]) => limit && <Meter key={label} label={label} limit={limit} agent={name} now={now} remaining={remaining} />) : <p className="usage-empty">{empty}</p>}
    <button className="usage-link" onClick={event => openWebLink(url, event.ctrlKey || event.metaKey)}>Open usage on {site}<Icon name="external" size={12} /></button>
  </div>
}

export default function UsagePanel({ agents, visibility, onClose }: { agents: AgentInfo[]; visibility: Settings['usageVisibility']; onClose: () => void }) {
  const [usage, setUsage] = useState<{ claude: ClaudeUsage; claude2: ClaudeUsage; codex: Usage } | null>(null)
  const [quota, setQuota] = useState<AntigravityQuota | null>(null)
  const [pending, setPending] = useState<NonNullable<Settings['usageVisibility']>>({})
  const providers = agents.filter(agent => supportsUsage(agent.id) && agent.available)
  const visible = (id: AgentInfo['id']) => pending[id] ?? visibility?.[id] ?? (id !== 'claude2')
  async function toggle(id: AgentInfo['id'], checked: boolean) {
    setPending(previous => ({ ...previous, [id]: checked }))
    try { await api('/settings', { usageVisibility: { [id]: checked } }) }
    catch (error) { reportError(error) }
    finally { setPending(previous => { const next = { ...previous }; delete next[id]; return next }) }
  }
  const shown = providers.filter(agent => visible(agent.id))
  const antigravity = shown.find(agent => agent.id === 'antigravity')
  const showQuota = Boolean(antigravity)
  const [error, setError] = useState('')
  const [now, setNow] = useState(0)
  const generation = useRef(0)
  const invalidate = useCallback(() => { generation.current++ }, [])
  const refresh = useCallback(async (force = false) => {
    const request = ++generation.current
    if (showQuota) {
      void api<AntigravityQuota>(`/usage/antigravity${force ? '?refresh=1' : ''}`).then(result => {
        if (request === generation.current) { setQuota(result); setNow(Date.now()) }
      }).catch(() => {
        if (request === generation.current) setQuota({ groups: [], updatedAt: null, message: 'Could not load Antigravity limits. Refresh to try again.' })
      })
    }
    try { const result = await api<{ claude: ClaudeUsage; claude2: ClaudeUsage; codex: Usage }>('/usage'); if (request === generation.current) { setUsage(result); setNow(Date.now()); setError('') } }
    catch (error) { if (request === generation.current) setError(error instanceof Error ? error.message : String(error)) }
  }, [showQuota])
  useEffect(() => {
    void Promise.resolve().then(() => refresh()); const onFocus = () => { void refresh() }; window.addEventListener('focus', onFocus)
    const timer = window.setInterval(onFocus, 30000)
    return () => { invalidate(); window.removeEventListener('focus', onFocus); clearInterval(timer) }
  }, [refresh, invalidate])
  const claudes = shown.filter(item => ['claude', 'claude2'].includes(item.id)), codex = shown.find(item => item.id === 'codex')
  return <section className="usage-panel" aria-label="Usage">
    <header><span><Icon name="gauge" size={16} /><strong>Usage</strong></span><div>
      <button className="desk-icon" onClick={() => void refresh(true)} title="Refresh usage" aria-label="Refresh usage"><Icon name="refresh" size={14} /></button>
      <button className="desk-icon" onClick={onClose} aria-label="Close usage"><Icon name="close" size={16} /></button>
    </div></header>
    <details className="usage-filters">
      <summary>Show providers</summary>
      <div>{providers.map(({ id, label }) => <label key={id}><input type="checkbox" checked={visible(id)} disabled={id in pending}
        onChange={event => void toggle(id, event.target.checked)} />{id === 'claude' ? 'Claude' : label}</label>)}</div>
    </details>
    {!shown.length && <p className="usage-empty">Select a provider above to see its usage.</p>}
    {error && <p className="desk-error-inline" role="alert">{error}</p>}
    {usage && claudes.map(claude => { const limits = usage[claude.id as 'claude' | 'claude2']; return <Provider key={claude.id} name={claude.id === 'claude2' ? 'Claude 2' : 'Claude'} color={claude.color} usage={limits} weekly="Weekly · all models" site="claude.ai" url="https://claude.ai/settings/usage" now={now}
      empty={limits.customStatusLine ? 'Your own Claude status line is active, so Mr. Свин does not replace it to read usage.' : !limits.enabled ? 'Mr. Свин cannot add its Claude status line from this installation path.' : 'Usage appears after Claude replies in a chat started or resumed here. It is available for Claude Pro and Max plans.'} /> })}
    {usage && codex && <Provider name="Codex" color={codex.color} usage={usage.codex} weekly="Weekly" site="chatgpt.com" url="https://chatgpt.com/codex/settings/usage" now={now} remaining
      empty="Usage appears after Codex replies in a chat. It is available when Codex is signed in with a ChatGPT plan." />}
    {antigravity && <div className="usage-provider" role="group" aria-label="Antigravity usage">
      <h3><span style={{ color: antigravity.color }}>Antigravity</span>{quota?.updatedAt && <small>Updated {updated(quota.updatedAt, now)}</small>}</h3>
      {quota?.groups.length ? quota.groups.map(group => <div key={group.name} role="group" aria-label={group.name}>
        <h4>{group.name}</h4>
        {group.buckets.map(bucket => <Meter key={bucket.label} label={bucket.label} limit={bucket} agent="Antigravity" now={now} remaining />)}
      </div>) : <p className="usage-empty" role="status">{quota?.message || 'Reading Antigravity limits…'}</p>}
    </div>}
  </section>
}
