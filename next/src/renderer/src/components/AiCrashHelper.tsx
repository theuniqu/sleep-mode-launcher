// Кнопка «Разобрать с ИИ» под отчётом о краше: ИИ предлагает исправления, лаунчер применяет только то, что игрок отметил.
import { useState } from 'react'
import { call } from '../api'
import type { AiAction, AiPlan } from '@shared/ipc'

const label = (a: AiAction): string => {
  switch (a.type) {
    case 'disable_mod': return `Отключить мод ${a.file}`
    case 'set_ram': return `Выделить памяти: ${a.mb} МБ`
    case 'auto_java': return 'Выбирать Java автоматически'
    case 'repair_files': return 'Проверить и восстановить файлы игры'
    case 'reset_jvm_args': return 'Убрать свои JVM-аргументы'
    case 'remove_config': return `Убрать конфиг ${a.file} (останется копия .bak)`
  }
}

export function AiCrashHelper({ instanceId, onSettings }: { instanceId: string; onSettings: () => void }) {
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState<AiPlan | null>(null)
  const [pick, setPick] = useState<boolean[]>([])
  const [err, setErr] = useState(''); const [result, setResult] = useState<{ done: string[]; failed: string[] } | null>(null)
  const clean = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

  const run = async () => {
    setBusy(true); setErr(''); setResult(null)
    try {
      const cfg = await call('ai:get')
      if (!cfg.model || !cfg.baseUrl) { setErr('Сначала укажите адрес, модель и ключ ИИ в настройках'); return }
      const r = await call('ai:diagnose', instanceId)
      if (!r.ok) { setErr(r.error); return }
      setPlan(r.plan); setPick(r.plan.actions.map(() => true))
    } catch (e) { setErr(clean(e)) } finally { setBusy(false) }
  }
  const apply = async () => {
    if (!plan) return
    setBusy(true)
    try { const r = await call('ai:apply', instanceId, plan.actions.filter((_, i) => pick[i])); if (r.ok) { setResult({ done: r.done, failed: r.failed }); setPlan(null) } else setErr(r.error) } catch (e) { setErr(clean(e)) } finally { setBusy(false) }
  }

  return (
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid rgba(255,255,255,.08)' }}>
      {!plan && <button className="btn sm" disabled={busy} onClick={() => void run()}>{busy ? 'ИИ разбирает лог…' : 'Разобрать с ИИ'}</button>}
      {err && <div className="err-line" style={{ marginTop: 8 }}>{err} {err.includes('настройках') && <button className="link" onClick={onSettings}>Открыть настройки</button>}</div>}
      {plan && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {plan.summary && <div><b>Причина:</b> {plan.summary}</div>}
          {plan.steps.length > 0 && <ul style={{ margin: 0, paddingLeft: 18 }}>{plan.steps.map(s => <li key={s}>{s}</li>)}</ul>}
          {plan.actions.length > 0 && <span className="muted">Что лаунчер может сделать сам (отметьте нужное):</span>}
          {plan.actions.map((a, i) => (
            <label key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={pick[i] ?? false} onChange={e => setPick(p => p.map((v, j) => j === i ? e.target.checked : v))} />{label(a)}</label>
          ))}
          {plan.rejected > 0 && <span className="muted">Ещё {plan.rejected} предложений ИИ лаунчер отклонил как небезопасные или неподходящие.</span>}
          <div style={{ display: 'flex', gap: 8 }}>
            {plan.actions.length > 0 && <button className="btn sm" disabled={busy || !pick.some(Boolean)} onClick={() => void apply()}>Применить</button>}
            <button className="btn sm" onClick={() => setPlan(null)}>Скрыть</button>
          </div>
        </div>
      )}
      {result && <div style={{ marginTop: 8 }}>{result.done.map(d => <div key={d}>✓ {d}</div>)}{result.failed.map(f => <div key={f} className="err-line">{f}</div>)}</div>}
    </div>
  )
}
