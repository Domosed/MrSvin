import { useEffect, useRef, useState } from 'react'
import { api } from './client'
import { Icon } from './Icons'
import { isClaude, type ChatContext, type ChatSession, type ContextCategory } from './types'
import './context-meter.css'

const short = (value: number) => (Math.round(value * 10) / 10).toString()
const tokens = (value: number | null | undefined) => value == null ? '—' : value >= 1e6 ? `${short(value / 1e6)}M` : value >= 1e3 ? `${short(value / 1e3)}k` : String(value)
const percent = (value: number | null | undefined, digits = 0) => value == null ? '—' : `${value.toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: 1 })} %`
const time = (at: string) => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
// Claude Code's own colors for the largest categories; the rest stay neutral.
const colors: Record<string, string> = { 'System tools': '#3d84f5', Messages: '#e0592f', 'MCP tools': '#18a064', 'System prompt': '#d99a16', 'Autocompact buffer': '#5d5f6a', 'Free space': '#2c2d35' }
const color = (item: ContextCategory) => colors[item.name] || (item.deferred ? '#45474f' : '#a4a4ae')
const titles: Record<string, string> = { 'MCP Tools': 'Инструменты MCP', 'Memory Files': 'Файлы памяти', Skills: 'Навыки', 'Custom Agents': 'Собственные агенты', Agents: 'Агенты' }
const reserved = ['Autocompact buffer', 'Free space']
// Largest first, then the reserved space, then tools that load only on demand.
const rank = (item: ContextCategory) => item.deferred ? 2 : reserved.includes(item.name) ? 1 : 0
const ordered = (items: ContextCategory[]) => [...items].sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? reserved.indexOf(a.name) - reserved.indexOf(b.name) : (b.tokens || 0) - (a.tokens || 0)))

const number = new Intl.NumberFormat('en-US')

export default function ContextMeter({ session, connected }: { session: ChatSession; connected: boolean }) {
  const [data, setData] = useState<ChatContext | null>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<{ at: number; previous: string | null } | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const { id, nativeId } = session
  const claude = isClaude(session.agent)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (!claude || !connected) return
    let current = true
    let latest = 0
    const load = async () => {
      const request = ++latest
      try {
        const next = await api<ChatContext>(`/sessions/${id}/context?nativeId=${encodeURIComponent(nativeId ?? '')}`)
        if (current && request === latest) setData(next)
      } catch { /* The next update retries. */ }
    }
    void load()
    const timer = window.setInterval(() => void load(), open || pending ? 1500 : 15000)
    return () => { current = false; clearInterval(timer) }
  }, [claude, connected, id, nativeId, open, pending, session.completionVersion, session.activity])
  // /context records its report in the transcript; wait for one newer than the request.
  useEffect(() => {
    if (!pending) return
    const at = Date.parse(data?.breakdown?.at || '') || 0
    const done = data?.breakdown?.at !== pending.previous && at >= pending.at - 2000
    const timer = window.setTimeout(() => { setPending(null); if (!done) setError('Claude не показал /context. Проверьте терминал чата.') }, done ? 0 : Math.max(0, pending.at + 20000 - Date.now()))
    return () => clearTimeout(timer)
  }, [pending, data])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', outside); window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape) }
  }, [open])
  const refresh = async () => {
    setError('')
    setSending(true)
    try {
      const result = await api<{ at: string }>(`/sessions/${id}/context`, { nativeId: nativeId ?? null })
      if (mounted.current) setPending({ at: Date.parse(result.at) || Date.now(), previous: data?.breakdown?.at ?? null })
    } catch (error) {
      if (!mounted.current) return
      setPending(null)
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      if (mounted.current) setSending(false)
    }
  }
  const usage = session.contextUsage
  const breakdown = data?.breakdown
  const local = data?.total
  const submittedAt = Date.parse(session.lastInputAt || '')
  const localAt = Date.parse(local?.at || '')
  const nativeAt = Date.parse(usage?.updatedAt || '')
  const currentLocal = !!local && (!Number.isFinite(submittedAt) || localAt >= submittedAt)
  const preferLocal = currentLocal && (Number.isFinite(nativeAt) && localAt > nativeAt || usage?.usedTokens == null && usage?.reason !== 'compacted')
  const compacted = connected && (preferLocal ? local?.compacted : usage?.reason === 'compacted')
  const used = connected && !compacted ? (preferLocal ? local?.used : usage?.usedTokens) ?? null : null
  const exactLimit = claude ? local?.window ?? breakdown?.window : null
  const limit = connected ? exactLimit ?? usage?.limitTokens ?? null : null
  const usedPercent = used === null || limit === null || limit <= 0 ? null
    : preferLocal && local?.percent != null ? local.percent : Math.round(used / limit * 100)
  const estimatedLimit = claude && exactLimit == null && limit !== null
  const detail = !connected ? 'Unknown · disconnected'
    : compacted ? 'Unknown · waiting after compact'
    : used !== null ? limit === null ? `${number.format(used)} tokens · limit unknown` : `${usedPercent}% used · ${number.format(used)} / ${number.format(limit)} tokens`
    : usage?.reason === 'unavailable' || !['codex', 'claude', 'claude2', 'opencode', 'antigravity'].includes(session.agent) ? 'Unavailable'
    : limit !== null ? `Unknown · limit ${number.format(limit)} tokens`
    : 'Unknown · waiting for native data'
  const label = estimatedLimit && connected ? `${detail} · estimated limit` : detail
  const title = [
    'Latest reported context occupancy.',
    estimatedLimit ? 'The limit is estimated from the model name, not reported by the CLI.' : '',
    usage?.source === 'antigravity' ? 'Antigravity: the CLI estimate of the latest request context and its context limit.' : '',
    usage?.source === 'opencode' ? 'OpenCode: latest completed message tokens. The event does not report a context limit.' : '',
    usage?.updatedAt ? `Native report: ${usage.updatedAt}` : '',
  ].filter(Boolean).join(' ')
  const level = usedPercent == null ? '' : usedPercent >= 80 ? 'high' : usedPercent >= 60 ? 'warn' : ''
  const scale = breakdown?.window || 0
  const segments = breakdown && scale ? breakdown.categories.filter(item => !item.deferred && !reserved.includes(item.name) && item.tokens) : []
  return <div className="chat-context-usage" ref={box}>
    <div className="context-summary" role="status" aria-label="Session context usage" title={`${label}. ${title}`}>
      {claude && connected
        ? <button className="context-chip" aria-expanded={open} aria-label="Контекст чата" onClick={() => setOpen(value => !value)}><span className="context-prefix">Context </span><strong>{label}</strong></button>
        : <span className="context-readout"><span className="context-prefix">Context </span><strong>{label}</strong></span>}
      {usedPercent !== null && <meter min={0} max={100} value={Math.min(100, usedPercent)} aria-label="Context used" />}
    </div>
    {open && connected && claude && <section className="context-panel" aria-label="Контекст">
      <header><strong>Контекст</strong><button className="desk-icon" onClick={() => setOpen(false)} aria-label="Закрыть контекст"><Icon name="close" size={15} /></button></header>
      <div className="context-total"><span>Использовано: {percent(usedPercent)}</span><span>{tokens(used)} / {tokens(limit)}</span></div>
      <div className={`context-stack ${level}`} role="img" aria-label={`Заполнено ${percent(usedPercent)}`}>
        {segments.length ? segments.map(item => <i key={item.name} style={{ width: `${(item.tokens || 0) / scale * 100}%`, background: color(item) }} />) : <i style={{ width: `${Math.min(100, usedPercent ?? 0)}%` }} />}
      </div>
      {compacted && <p className="context-note">Контекст сжат через /compact. Значение обновится после следующего ответа.</p>}
      {used == null && !compacted && <p className="context-note">Данные появятся после первого ответа агента.</p>}
      {used != null && limit == null && <p className="context-note">Размер окна станет известен после /context или ответа с активной статус-строкой.</p>}
      {breakdown ? <ul className="context-categories">{ordered(breakdown.categories).map(item => <li key={item.name} className={item.deferred ? 'deferred' : ''}>
        <i style={{ background: color(item) }} /><span>{item.name}</span><span>{tokens(item.tokens)}</span><strong>{item.deferred ? '—' : percent(item.percent, 1)}</strong>
      </li>)}</ul> : <p className="context-note">Разбивка по категориям появится после /context. Нажмите «Обновить».</p>}
      {breakdown?.lists.map(list => <details key={list.title} className="context-list"><summary><span>{titles[list.title] || list.title}</span><small>{list.items.length}</small></summary>
        <ul>{list.items.map((item, index) => <li key={`${item.name}-${index}`}><span title={item.detail || undefined}>{item.name}{item.detail && <small>{item.detail}</small>}</span><span>{tokens(item.tokens)}</span></li>)}</ul>
      </details>)}
      <footer>
        <span>{breakdown?.at ? `Разбивка из /context · ${time(breakdown.at)}` : 'Разбивки ещё нет'}</span>
        <button className="context-refresh" disabled={!data?.refreshable || session.status !== 'running' || session.activity !== 'idle' || !!session.waitingFor || sending || !!pending} onClick={() => void refresh()} title={data?.refreshable ? 'Отправить /context в этот чат. Команда локальная и не тратит токены.' : 'Доступно, когда чат запущен и агент свободен'}>
          <Icon name="refresh" size={12} />{pending || sending ? 'Обновляю…' : 'Обновить'}
        </button>
      </footer>
      {error && <p className="desk-error-inline" role="alert">{error}</p>}
    </section>}
  </div>
}
