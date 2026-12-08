import { useEffect, useState, type CSSProperties } from 'react'
import { AgentLogo } from './Icons'
import type { UsageLimit } from './types'
import type { useUsage } from './usageData'

type WindowLimit = { limit: UsageLimit; group?: string }

function valid(limit: UsageLimit | null, now: number, freshWithoutReset = false): limit is UsageLimit {
  return !!limit && !limit.reset && Number.isFinite(limit.usedPercentage)
    && limit.usedPercentage >= 0 && limit.usedPercentage <= 100
    && (limit.resetsAt == null ? freshWithoutReset : limit.resetsAt * 1000 > now)
}

function summary({ limit }: WindowLimit) {
  // Native Antigravity fractions may round just below exact thresholds.
  const remaining = Math.round((100 - limit.usedPercentage) * 1e8) / 1e8
  return { remaining, text: `${Math.floor(remaining)}%`, tone: remaining >= 80 ? 'blue' : remaining >= 20 ? 'green' : 'red' }
}

function describe(name: string, entry: WindowLimit) {
  const { text } = summary(entry)
  const reset = entry.limit.resetsAt ? new Date(entry.limit.resetsAt * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : ''
  return `${name} · остаток ${text}${entry.group ? ` · ${entry.group}` : ''}${reset ? ` · сброс ${reset}` : ''}`
}

function UsageBadge({ entry, weekly = false }: { entry: WindowLimit; weekly?: boolean }) {
  const { remaining, text, tone } = summary(entry)
  return <span className="header-usage-window" data-window={weekly ? 'weekly' : '5h'} data-tone={tone} data-empty={remaining === 0 || undefined}>
    {weekly && <span className="header-usage-period">Неделя</span>}
    <span className="header-usage-ring" style={{ '--remaining': `${remaining}%` } as CSSProperties} />
    <span className="header-usage-percent">{text}</span>
  </span>
}

export default function HeaderUsage({ data, onOpen }: { data: ReturnType<typeof useUsage>; onOpen: () => void }) {
  const { shown, usage, quota, checkedAt } = data
  const [clock, setClock] = useState(Date.now)
  const now = Math.max(clock, checkedAt)
  const quotaAt = Date.parse(quota?.updatedAt || '')
  const quotaExpires = quotaAt + 5 * 60_000
  const expiries = [quotaExpires]
  for (const { id } of shown) {
    if (id === 'antigravity') {
      for (const group of quota?.groups || []) for (const bucket of group.buckets) {
        if (bucket.resetsAt != null) expiries.push(bucket.resetsAt * 1000)
      }
    } else if (usage && (id === 'codex' || id === 'claude' || id === 'claude2')) {
      const account = usage[id]
      for (const limit of [account?.fiveHour, account?.sevenDay]) {
        if (limit?.resetsAt != null) expiries.push(limit.resetsAt * 1000)
      }
    }
  }
  const nextExpiry = Math.min(...expiries.filter(at => at > now))
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return
    const delay = Math.min(2147483647, Math.max(0, nextExpiry - Date.now()))
    const timer = window.setTimeout(() => setClock(Date.now()), delay)
    return () => clearTimeout(timer)
  }, [nextExpiry, now])
  return shown.map(agent => {
    const id = agent.id
    let fiveHour: WindowLimit | undefined
    let weekly: WindowLimit | undefined
    if (id === 'antigravity') {
      const fresh = quotaAt <= now + 1000 && now < quotaExpires
      for (const group of quota?.groups || []) for (const limit of group.buckets) {
        if (!valid(limit, now, fresh)) continue
        if (limit.window === '5h' && (!fiveHour || limit.usedPercentage > fiveHour.limit.usedPercentage)) fiveHour = { limit, group: group.name }
        if (limit.window === 'weekly' && (!weekly || limit.usedPercentage > weekly.limit.usedPercentage)) weekly = { limit, group: group.name }
      }
    } else if (id === 'codex' || id === 'claude' || id === 'claude2') {
      const account = usage?.[id]
      const claude = id === 'codex' ? null : usage?.[id]
      if (!account?.available || (claude && (!claude.enabled || claude.customStatusLine))) return null
      if (valid(account.fiveHour, now)) fiveHour = { limit: account.fiveHour }
      if (valid(account.sevenDay, now)) weekly = { limit: account.sevenDay }
    }
    const showWeekly = weekly && summary(weekly).remaining <= 15 ? weekly : undefined
    if (!fiveHour && !showWeekly) return null
    const name = id === 'claude' ? 'Claude' : agent.label
    const title = [name, fiveHour && describe('5 ч', fiveHour), showWeekly && describe('Неделя', showWeekly)].filter(Boolean).join(' · ')
    return <button key={id} type="button" className="header-usage-badge" data-provider={id} title={title} aria-label={title} onClick={onOpen}>
      <span className="header-usage-logo" style={{ color: agent.color }}><AgentLogo agent={id} size={14} /></span>
      {fiveHour && <UsageBadge entry={fiveHour} />}
      {showWeekly && <UsageBadge entry={showWeekly} weekly />}
    </button>
  })
}
