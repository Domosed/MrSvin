import { useEffect, useState } from 'react'
import { api } from './client'
import type { AgentId } from './types'

interface ModelOption { id: string; label: string }

export default function ModelPicker({ agent, value, choose }: { agent: AgentId; value: string; choose: (model: string) => void }) {
  const [options, setOptions] = useState<ModelOption[]>([])
  const [custom, setCustom] = useState(false)
  useEffect(() => {
    let alive = true
    void api<{ models: ModelOption[] }>(`/models?agent=${agent}`).then(result => { if (alive) setOptions(result.models) }).catch(() => {})
    return () => { alive = false }
  }, [agent])
  const customValue = custom || !!value && !options.some(option => option.id === value)
  return <div className="desk-field model-field">
    <label htmlFor="chat-model">Модель <small>Можно изменить в чате через /model</small></label>
    <select id="chat-model" aria-label="Модель" value={customValue ? '__custom' : value} onChange={event => { setCustom(event.target.value === '__custom'); choose(event.target.value === '__custom' ? '' : event.target.value) }}>
      <option value="">По умолчанию в CLI</option>
      {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      <option value="__custom">Указать ID модели…</option>
    </select>
    {customValue && <input aria-label="ID модели" placeholder="ID модели" value={value} onChange={event => choose(event.target.value)} maxLength={200} required spellCheck={false} />}
    <small>{agent === 'codex' ? 'Модели из локального каталога Codex. Доступ проверяет CLI.' : 'Алиасы выбирают актуальную версию. Доступ зависит от аккаунта Claude.'}</small>
  </div>
}
