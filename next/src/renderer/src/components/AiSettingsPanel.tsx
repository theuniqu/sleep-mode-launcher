// Настройки ИИ-помощника по крашам: адрес, модель, ключ и прокси (для РФ). Ключ хранится зашифрованным и обратно в интерфейс не приходит.
import { useEffect, useState } from 'react'
import { call } from '../api'
import type { AiSettings } from '@shared/ipc'

export function AiSettingsPanel() {
  const [cfg, setCfg] = useState<AiSettings | null>(null)
  const [url, setUrl] = useState(''); const [model, setModel] = useState(''); const [proxy, setProxy] = useState(''); const [key, setKey] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void call('ai:get').then(c => { setCfg(c); setUrl(c.baseUrl); setModel(c.model); setProxy(c.proxy) }) }, [])
  const err = (e: unknown) => String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

  const save = async (): Promise<boolean> => {
    // маска вида socks5://user:***@host:port возвращается из ai:get, её обратно не отправляем
    const patch = { baseUrl: url, model, ...(proxy.includes(':***@') ? {} : { proxy }), ...(key ? { key } : {}) }
    const r = await call('ai:set', patch)
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return false }
    setCfg(r.settings); setKey(''); return true
  }
  const test = async () => {
    setBusy(true); setMsg(null)
    try { if (await save()) { const r = await call('ai:test'); setMsg(r.ok ? { ok: true, text: 'Связь есть: ИИ ответил' } : { ok: false, text: r.error }) } } catch (e) { setMsg({ ok: false, text: err(e) }) } finally { setBusy(false) }
  }
  const clearKey = async () => { const r = await call('ai:set', { key: '' }); if (r.ok) setCfg(r.settings) }

  if (!cfg) return null
  return (
    <div className="panel glass">
      <div className="row"><div><b>Адрес ИИ</b><span className="hint">Любой сервер, совместимый с OpenAI (например, OpenRouter). Только https://</span></div>
        <input className="field" style={{ width: 280 }} value={url} onChange={e => setUrl(e.target.value)} placeholder="https://openrouter.ai/api/v1" /></div>
      <div className="row"><div><b>Модель</b></div>
        <input className="field" style={{ width: 280 }} value={model} onChange={e => setModel(e.target.value)} placeholder="название модели" /></div>
      <div className="row"><div><b>Ключ</b><span className="hint">{cfg.keySet ? 'Сохранён и зашифрован, обратно не показывается' : 'Выдаёт сервис ИИ. Хранится зашифрованным на этом компьютере'}</span></div>
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="field" type="password" autoComplete="off" style={{ width: 200 }} value={key} onChange={e => setKey(e.target.value)} placeholder={cfg.keySet ? '••••••••' : 'вставьте ключ'} />
          {cfg.keySet && <button className="btn sm" onClick={() => void clearKey()}>Удалить</button>}
        </div></div>
      <div className="row"><div><b>Прокси</b><span className="hint">Нужен, если ИИ не открывается напрямую. Формат: socks5://логин:пароль@адрес:порт или http://адрес:порт. Пусто — без прокси</span></div>
        <input className="field" style={{ width: 280 }} value={proxy} onChange={e => setProxy(e.target.value)} placeholder="socks5://адрес:1080" /></div>
      <div className="row"><div><span className="hint" style={msg ? { color: msg.ok ? '#7bd88f' : '#ff8a82' } : undefined}>{msg?.text ?? 'В ИИ уходит только очищенный лог: без ника, имени пользователя Windows, токенов и адресов'}</span></div>
        <div style={{ display: 'flex', gap: 8 }}><button className="btn sm" disabled={busy} onClick={() => void save().then(ok => ok && setMsg({ ok: true, text: 'Сохранено' }))}>Сохранить</button><button className="btn sm" disabled={busy} onClick={() => void test()}>{busy ? 'Проверяю…' : 'Проверить связь'}</button></div></div>
    </div>
  )
}
