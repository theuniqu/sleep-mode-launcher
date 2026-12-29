import { useCallback, useEffect, useState } from 'react'
import type { FriendCode, Instance, ServerEntry, ServerStatus } from '@shared/ipc'
import { call } from '../api'
import { LOADER_NAMES } from '../instanceArt'

const RED = { color: '#ff8a82' }
const statusText = (s: ServerStatus) => (s.online ? `Включён · игроков: ${s.players} из ${s.max} · ${s.ms} мс` : `Выключен${s.version ? ` · ${s.version}` : ''}`)

/** Кнопка «Копировать», которая сама сообщает об успехе. */
function Copy({ text, label = 'Копировать', primary }: { text: string; label?: string; primary?: boolean }) {
  const [done, setDone] = useState('')
  const copy = () => navigator.clipboard.writeText(text).then(() => setDone('Скопировано'), () => setDone('Не вышло: выделите текст и нажмите Ctrl+C')).then(() => setTimeout(() => setDone(''), 2500))
  return <button className={`btn sm ${primary ? 'primary' : ''}`} onClick={() => void copy()}>{done || label}</button>
}

/** Вкладка «С друзьями»: серверы сборки, код для друзей и адрес в Radmin VPN. */
export function Friends({ inst, onChange, onJoin }: { inst: Instance; onChange: (l: Instance[]) => void; onJoin: (address: string) => void }) {
  const servers = inst.servers ?? []
  const [status, setStatus] = useState<Record<string, string>>({})
  const [address, setAddress] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [code, setCode] = useState<{ code: string; mods: number; missing: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [net, setNet] = useState<{ radmin: string | null; lan: number | null } | null>(null)

  const list = servers.map(s => s.address).join('|')
  const ping = useCallback(() => {
    for (const a of list.split('|').filter(Boolean)) {
      setStatus(p => ({ ...p, [a]: 'Проверяю…' }))
      void call('servers:ping', a).then(r => setStatus(p => ({ ...p, [a]: r.ok ? statusText(r.status) : r.error })))
    }
  }, [list])
  useEffect(ping, [ping])
  useEffect(() => {
    const load = () => { if (!document.hidden) void call('servers:network').then(r => { if (r.ok) setNet(r) }) }
    load()
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [])

  const store = async (next: ServerEntry[]) => { const r = await call('servers:set', inst.id, next); if (r.ok) { setError(''); onChange(r.instances) } else setError(r.error); return r.ok }
  const add = async () => { if (await store([...servers, { name, address }])) { setName(''); setAddress('') } }
  const share = async () => {
    setBusy(true); setError('')
    const r = await call('friends:share', inst.id)
    setBusy(false)
    if (r.ok) setCode(r); else setError(r.error)
  }
  const lan = net?.radmin && net.lan ? `${net.radmin}:${net.lan}` : null

  return (
    <>
      {error && <div className="muted" style={RED}>{error}</div>}
      <div className="section-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><span>Серверы</span>{servers.length > 0 && <button className="btn sm" onClick={ping}>Проверить</button>}</div>
      <div className="panel glass">
        {servers.map(s => (
          <div key={s.address} className="row">
            <div><b>{s.name}</b><span className="hint">{s.name !== s.address ? `${s.address} · ` : ''}{status[s.address] ?? ''}</span></div>
            <div className="ctl"><button className="btn sm primary" onClick={() => onJoin(s.address)}>Зайти</button><button className="btn sm" onClick={() => void store(servers.filter(x => x !== s))}>Убрать</button></div>
          </div>
        ))}
        <form className="row" onSubmit={e => { e.preventDefault(); void add() }}>
          <div><b>Добавить сервер</b><span className="hint">Aternos, другой хостинг или адрес друга в Radmin VPN</span></div>
          <div className="ctl">
            <input className="field" placeholder="имя.aternos.me" value={address} maxLength={260} onChange={e => setAddress(e.target.value)} />
            <input className="field" style={{ width: 150 }} placeholder="Название" value={name} maxLength={40} onChange={e => setName(e.target.value)} />
            <button className="btn" type="submit" disabled={!address.trim()}>Добавить</button>
          </div>
        </form>
      </div>

      <div className="section-title">Одинаковая сборка у друзей</div>
      <div className="panel glass">
        <div className="row">
          <div><b>Код для друзей</b><span className="hint">Друг вставит его в «Сборки» → «Код друга» и получит ту же версию, моды и серверы. Поменяли моды — отправьте новый код, и сборка друга обновится.</span></div>
          <div className="ctl"><button className="btn primary" disabled={busy} onClick={() => void share()}>{busy ? 'Готовлю…' : code ? 'Создать заново' : 'Создать код'}</button></div>
        </div>
        {code && (
          <div style={{ padding: '14px 0' }}>
            <textarea className="field wide" readOnly rows={3} value={code.code} onFocus={e => e.target.select()} style={{ resize: 'none', fontFamily: 'monospace', fontSize: 12 }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}><Copy text={code.code} label="Копировать код" primary /><span className="muted">Модов в коде: {code.mods}</span></div>
            {code.missing.length > 0 && <div className="muted" style={{ marginTop: 10 }}>Этих модов нет на Modrinth, отправьте их другу сами: {code.missing.join(', ')}</div>}
          </div>
        )}
      </div>

      <div className="section-title">Мой мир через Radmin VPN</div>
      <div className="panel glass">
        <div className="row">
          <div><b>{lan ? 'Мир открыт для друзей' : net?.radmin ? 'Radmin VPN включён' : 'Radmin VPN не найден'}</b>
            <span className="hint">{lan ? `Друзья из вашей сети Radmin заходят по адресу ${lan}` : net?.radmin ? `Ваш адрес: ${net.radmin}. В игре откройте свой мир, нажмите Esc → «Открыть для сети», и здесь появится полный адрес.` : 'Включите Radmin VPN и зайдите с друзьями в одну сеть: лаунчер сам найдёт ваш адрес.'}</span></div>
          {lan && <div className="ctl"><Copy text={lan} label="Копировать адрес" primary /></div>}
        </div>
      </div>
    </>
  )
}

/** Окно «Код друга»: показывает, что внутри, и ставит или обновляет сборку. */
export function FriendCodeDialog({ onClose, onDone }: { onClose: () => void; onDone: (inst: Instance, note: string) => void }) {
  const [text, setText] = useState('')
  const [info, setInfo] = useState<FriendCode | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    setInfo(null); setError('')
    if (!text.trim()) return
    let dead = false
    void call('friends:preview', text).then(r => { if (dead) return; if (r.ok) setInfo(r); else setError(r.error) })
    return () => { dead = true }
  }, [text])
  const join = async () => {
    setBusy('Подготовка…'); setError('')
    const off = window.api.on('packs:progress', p => setBusy(`${p.stage} · ${p.percent}%`))
    const r = await call('friends:join', text)
    off(); setBusy(null)
    if (!r.ok) { setError(r.error); return }
    const notes = [r.updated ? `Сборка «${r.instance.name}» обновлена: добавлено модов ${r.added}, убрано ${r.removed}` : `Сборка «${r.instance.name}» готова`]
    if (r.missing.length) notes.push(`Попросите у друга файлы: ${r.missing.join(', ')}`)
    if (r.lost) notes.push(`Модов, удалённых с Modrinth: ${r.lost}`)
    onDone(r.instance, notes.join('. '))
  }
  return (
    <div className="modal" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <form className="sheet glass" onSubmit={e => { e.preventDefault(); void join() }}>
        <h3>Код друга</h3>
        <textarea className="field wide" autoFocus rows={4} placeholder="SMF1-…" value={text} disabled={busy !== null} onChange={e => setText(e.target.value)} style={{ resize: 'none', fontFamily: 'monospace', fontSize: 12 }} />
        {info && (
          <div className="muted" style={{ marginTop: 12 }}>
            <b style={{ color: 'var(--text)' }}>{info.name}</b> · Minecraft {info.mc} · {LOADER_NAMES[info.loader]} · модов: {info.mods}{info.borya ? ' · Боря' : ''}
            {info.servers.length > 0 && <div>Серверы: {info.servers.map(s => s.name).join(', ')}</div>}
            {info.update && <div style={{ marginTop: 6 }}>Обновится ваша сборка «{info.update}». Добавленные вами моды и миры останутся.{info.mcFrom !== info.mc ? ` Версия игры сменится с ${info.mcFrom} на ${info.mc}: сначала сделайте копию миров.` : ''}</div>}
          </div>
        )}
        {error && <div className="muted" style={{ ...RED, marginTop: 12 }}>{error}</div>}
        <div className="sheet-actions"><button type="button" className="btn" disabled={busy !== null} onClick={onClose}>Отмена</button><button type="submit" className="btn primary" disabled={!info || busy !== null}>{busy ?? (info?.update ? 'Обновить сборку' : 'Установить')}</button></div>
      </form>
    </div>
  )
}
