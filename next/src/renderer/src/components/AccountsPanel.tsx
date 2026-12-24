import { useEffect, useState } from 'react'
import type { AuthDone } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'
import { SkinDialog } from '../skin/SkinDialog'
import { STEVE_ID, useActiveSkin } from '../skin/useActiveSkin'
import { MsLogo } from './MsLogin'
import { skinHead } from '../skin/model'

function Head({ data }: { data: string | null }) {
  const [url, setUrl] = useState('')
  useEffect(() => { let off = false; void skinHead(data).then(u => { if (!off) setUrl(u) }).catch(() => undefined); return () => { off = true } }, [data])
  return url ? <img src={url} alt="" width={38} height={38} style={{ imageRendering: 'pixelated', borderRadius: 10 }} /> : <div style={{ width: 38, height: 38 }} />
}

/** Профили: офлайн-ники, вход через Microsoft, скин. */
export function AccountsPanel() {
  const { settings, save } = useSettings()
  const { skins, accounts, reload } = useActiveSkin()
  const [nick, setNick] = useState('')
  const [error, setError] = useState('')
  const [waiting, setWaiting] = useState<string | null>(null) // адрес страницы входа Microsoft, пока ждём возврата из браузера
  const [clientId, setClientId] = useState(settings.msClientId)
  const [dialog, setDialog] = useState(false)
  useEffect(() => setClientId(settings.msClientId), [settings.msClientId])
  useEffect(() => window.api.on('auth:done', (r: AuthDone) => { setWaiting(null); if (r.ok) void reload(); else if (r.error !== 'Отменено') setError(r.error) }), [reload])
  const [builtin, setBuiltin] = useState(false)
  useEffect(() => { void call('app:info').then(i => setBuiltin(i.msBuiltin)) }, [])
  const ownId = !builtin || Boolean(settings.msClientId) // поле нужно, только если нет встроенного Client ID или игрок уже указал свой

  const active = accounts.list.find(a => a.id === accounts.active) ?? null
  const licensed = accounts.list.some(a => a.type === 'microsoft') // игра по нику открывается после входа с лицензией
  const act = async (fn: () => Promise<unknown>) => { setError(''); try { await fn() } catch (e) { setError((e as Error).message) } await reload() }
  const login = async () => {
    setError('')
    if (clientId !== settings.msClientId) await save({ msClientId: clientId.trim() })
    const r = await call('acc:msLogin')
    if (!r.ok) return setError(r.error)
    setWaiting(r.url)
  }
  const check = async () => { const r = await call('acc:checkClient', clientId); setError(r.ok ? '' : r.error); if (r.ok) await save({ msClientId: clientId.trim() }) }

  return (
    <>
      <div className="panel glass">
        {accounts.list.length === 0 && <div className="row"><div><b>Профилей пока нет</b><span className="hint">Войдите через Microsoft в аккаунт, где куплен Minecraft</span></div></div>}
        {accounts.list.map(a => {
          const skin = a.skinId ? skins.find(s => s.id === a.skinId) : undefined
          return (
            <div key={a.id} className="row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <Head data={skin?.data ?? null} />
                <div><b>{a.name}</b><span className="hint">{a.type === 'microsoft' ? 'Microsoft-аккаунт' : licensed ? 'Офлайн-профиль' : 'Офлайн-профиль · нужен вход с лицензией'}</span></div>
              </div>
              <div className="ctl" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {a.id === accounts.active ? <span className="badge ok">Активный</span> : <button className="btn sm" onClick={() => void act(() => call('acc:setActive', a.id))}>Использовать</button>}
                <button className="btn sm" onClick={() => void act(() => call('acc:remove', a.id))}>Удалить</button>
              </div>
            </div>
          )
        })}
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div><b>Вход через Microsoft</b><span className="hint">Откроется страница входа Microsoft. Ник и скин с лицензии подставятся сами.{ownId && ' Нужен Client ID приложения Azure (публичный клиент, адрес перенаправления http://localhost); Mojang должна одобрить его для Minecraft API'}</span></div>
          <div className="ctl" style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>
            {ownId && <input className="field" placeholder="Client ID (GUID)" value={clientId} onChange={e => setClientId(e.target.value)} style={{ width: 300 }} />}
            <div style={{ display: 'flex', gap: 8 }}>
              {ownId && <button className="btn" onClick={() => void check()} disabled={!clientId.trim()}>Проверить</button>}
              <button className="btn primary" onClick={() => void login()} disabled={(!builtin && !clientId.trim()) || waiting !== null}><MsLogo /> Войти через Microsoft</button>
            </div>
          </div>
        </div>
        {waiting && (
          <div className="row">
            <div><b>Страница входа Microsoft открыта в браузере</b><span className="hint">Войдите в аккаунт и подтвердите доступ: лаунчер заметит вход сам. Если страница не открылась, нажмите «Открыть снова»</span></div>
            <div className="ctl" style={{ display: 'flex', gap: 8 }}>
              <button className="btn" onClick={() => window.open(waiting)}>Открыть снова</button>
              <button className="btn" onClick={() => { void call('acc:msCancel'); setWaiting(null) }}>Отмена</button>
            </div>
          </div>
        )}
        <div className="row">
          <div><b>Новый офлайн-профиль</b><span className="hint">{licensed ? 'Ник: 3–16 символов, латиница, цифры, _' : 'Доступен после входа через Microsoft в аккаунт с купленным Minecraft'}</span></div>
          <div className="ctl" style={{ display: 'flex', gap: 8 }}>
            <input className="field" placeholder="Ник" value={nick} disabled={!licensed} onChange={e => setNick(e.target.value)} style={{ width: 160 }} />
            <button className="btn primary" disabled={!licensed || nick.trim().length < 3} onClick={() => void act(async () => { await call('acc:addOffline', nick); setNick('') })}>Добавить</button>
            <button className="btn" onClick={() => setDialog(true)}>Скин…</button>
          </div>
        </div>
        {error && <div className="row"><span className="muted" style={{ color: '#ff8a82' }}>{error}</span></div>}
      </div>
      {dialog && <SkinDialog skins={skins} currentId={active?.skinId ?? settings.skinId ?? STEVE_ID} accountId={active?.id ?? null} onClose={changed => { setDialog(false); if (changed) void reload() }} />}
    </>
  )
}
