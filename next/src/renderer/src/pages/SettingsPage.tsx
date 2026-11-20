import { ACCENTS, THEMES, themeGradient } from '../theme'
import { useSettings } from '../useSettings'
import { AccountsPanel } from '../components/AccountsPanel'
import { Maintenance } from '../components/Maintenance'
import { UpdateBanner } from '../components/UpdateBanner'
import { useState } from 'react'
import type { LowPower } from '@shared/ipc'

export function SettingsPage() {
  const { settings: s, save, preview } = useSettings()
  const [idError, setIdError] = useState('')
  return (
    <>
      <h2 className="title">Настройки</h2>
      <div className="section-title">Профили</div>
      <AccountsPanel />
      <div className="section-title">Оформление</div>
      <div className="panel glass">
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div><b>Темы</b><span className="hint">Готовые наборы: цвет фона и акцент одним нажатием</span></div>
          <div className="themes">
            {THEMES.map(t => (
              <button key={t.id} className={`theme ${s.themePreset === t.id ? 'on' : ''}`}
                onClick={() => void save({ accent: t.accent, bgHue: t.hue, bgSat: t.sat, themePreset: t.id })}>
                <i style={{ backgroundImage: themeGradient(t.hue, t.sat) }}><u style={{ background: t.accent }} /></i><span>{t.name}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="row"><div><b>Акцентный цвет</b></div>
          <div className="dots">
            {ACCENTS.map(c => <button key={c} style={{ background: c }} className={s.accent.toLowerCase() === c.toLowerCase() ? 'on' : ''} onClick={() => void save({ accent: c, themePreset: null })} />)}
            <input type="color" value={s.accent} onChange={e => void save({ accent: e.target.value, themePreset: null })} />
          </div>
        </div>
        <div className="row"><div><b>Фон</b><span className="hint">Оттенок и насыщенность фона лаунчера</span></div>
          <div className="ctl" style={{ flexDirection: 'column', gap: 10, alignItems: 'stretch', width: 260 }}>
            <input type="range" className="hue" min={0} max={360} value={s.bgHue} onChange={e => preview({ bgHue: +e.target.value })} onMouseUp={() => void save({ bgHue: s.bgHue, themePreset: null })} />
            <input type="range" min={0} max={45} value={s.bgSat} onChange={e => preview({ bgSat: +e.target.value })} onMouseUp={() => void save({ bgSat: s.bgSat, themePreset: null })} />
          </div>
        </div>
      </div>
      <div className="section-title">Обновления лаунчера</div>
      <div className="panel glass"><UpdateBanner compact /></div>
      <div className="section-title">Производительность</div>
      <div className="panel glass">
        <div className="row"><div><b>Режим для слабых ПК</b><span className="hint">Без размытия, теней и анимаций. «Авто» включается на слабых компьютерах</span></div>
          <select className="dd" value={s.lowPower} onChange={e => void save({ lowPower: e.target.value as LowPower })}>
            <option value="auto">Авто</option><option value="on">Включён</option><option value="off">Выключен</option>
          </select>
        </div>
        <div className="row"><div><b>Анимации интерфейса</b></div>
          <label className="switch"><input type="checkbox" checked={s.animations} onChange={e => void save({ animations: e.target.checked })} /><i /></label>
        </div>
      </div>
      <div className="section-title">Игра и Discord</div>
      <div className="panel glass">
        <div className="row"><div><b>Прятать лаунчер во время игры</b><span className="hint">Окно уходит в трей и возвращается после выхода из игры</span></div>
          <label className="switch"><input type="checkbox" checked={s.hideOnLaunch} onChange={e => void save({ hideOnLaunch: e.target.checked })} /><i /></label>
        </div>
        <div className="row"><div><b>Статус в Discord</b><span className="hint">«Играет в Sleep Mode Launcher»: в меню, в мире или на сервере</span></div>
          <label className="switch"><input type="checkbox" checked={s.discordRpc} onChange={e => void save({ discordRpc: e.target.checked })} /><i /></label>
        </div>
        <div className="row"><div><b>Свой Application ID</b><span className="hint" style={idError ? { color: '#ff8a82' } : undefined}>{idError || 'Необязательно: число из 17–20 цифр. Пусто — используется встроенный'}</span></div>
          <input className="field" style={{ width: 220 }} placeholder="встроенный" defaultValue={s.discordAppId}
            onBlur={e => { if (e.target.value.trim() !== s.discordAppId) save({ discordAppId: e.target.value }).then(() => setIdError(''), (err: Error) => setIdError(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))) }} />
        </div>
      </div>
      <Maintenance />
    </>
  )
}
