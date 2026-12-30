import { ACCENTS, THEMES, themeGradient } from '../theme'
import { useSettings } from '../useSettings'
import { AccountsPanel } from '../components/AccountsPanel'
import { Range } from '../components/Range'
import { Maintenance } from '../components/Maintenance'
import { AiSettingsPanel } from '../components/AiSettingsPanel'
import { UpdateBanner } from '../components/UpdateBanner'
import { useEffect, useState } from 'react'
import { call } from '../api'
import type { FestiveMode, LowPower, Settings } from '@shared/ipc'

export function SettingsPage() {
  const { settings: s, save, preview } = useSettings()
  const [idError, setIdError] = useState('')
  const [memTotal, setMemTotal] = useState(0)
  const [gameRoot, setGameRoot] = useState('')
  const [uninstallError, setUninstallError] = useState('')
  const [fieldError, setFieldError] = useState<Record<string, string>>({})
  useEffect(() => { void call('app:info').then(i => { setMemTotal(i.memTotal); setGameRoot(i.gameRoot) }) }, [s.gameDir])
  /** Сохраняет текстовое поле; текст ошибки главного процесса показывается под названием. */
  const commit = (key: 'jvmArgs' | 'javaPath' | 'gameDir', value: string) => {
    save({ [key]: key === 'javaPath' ? value.trim() || null : value } as Partial<Settings>)
      .then(() => setFieldError(e => ({ ...e, [key]: '' })), (err: Error) => setFieldError(e => ({ ...e, [key]: err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') })))
  }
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
            <Range className="hue" min={0} max={360} value={s.bgHue} onChange={e => preview({ bgHue: +e.target.value })} onMouseUp={() => void save({ bgHue: s.bgHue, themePreset: null })} />
            <Range min={0} max={45} value={s.bgSat} onChange={e => preview({ bgSat: +e.target.value })} onMouseUp={() => void save({ bgSat: s.bgSat, themePreset: null })} />
          </div>
        </div>
        <div className="row"><div><b>Новогоднее оформление</b><span className="hint">Снег, гирлянда и ёлки. «Авто» — с 1 декабря по 14 января. Во время игры и в свёрнутом окне снег не движется</span></div>
          <select className="dd" value={s.festive} onChange={e => void save({ festive: e.target.value as FestiveMode })}>
            <option value="auto">Авто</option><option value="on">Включено</option><option value="off">Выключено</option>
          </select>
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
      <div className="section-title">Запуск игры</div>
      <div className="panel glass">
        <div className="row"><div><b>Умный подбор памяти</b><span className="hint">Память подбирается под версию игры, число модов и ваш ПК{!s.autoRam && ` · сейчас вручную: ${(s.ramMb / 1024).toFixed(1).replace('.', ',')} ГБ`}</span></div>
          <label className="switch"><input type="checkbox" checked={s.autoRam} onChange={e => void save({ autoRam: e.target.checked })} /><i /></label>
        </div>
        {!s.autoRam && (
          <div className="row"><div><b>Оперативная память</b><span className="hint">{Math.round(s.ramMb)} МБ{memTotal ? ` из ${Math.round(memTotal / 1048576)} МБ в компьютере` : ''}</span></div>
            <Range min={1024} max={Math.max(4096, Math.floor((memTotal || 16 * 1073741824) / 1048576))} step={256} value={s.ramMb} onChange={e => preview({ ramMb: +e.target.value })} onMouseUp={() => void save({ ramMb: s.ramMb })} />
          </div>
        )}
        <div className="row"><div><b>Аргументы JVM (общие)</b><span className="hint" style={fieldError.jvmArgs ? { color: '#ff8a82' } : undefined}>{fieldError.jvmArgs || 'Заменяют рекомендуемые; у сборки могут быть свои'}</span></div>
          <input className="field" style={{ width: 260 }} placeholder="-XX:+UseG1GC" defaultValue={s.jvmArgs} onBlur={e => { if (e.target.value !== s.jvmArgs) commit('jvmArgs', e.target.value) }} />
        </div>
        <div className="row"><div><b>Своя Java для всех сборок</b><span className="hint" style={fieldError.javaPath ? { color: '#ff8a82' } : undefined}>{fieldError.javaPath || 'Пусто — лаунчер сам скачает и выберет нужную Java'}</span></div>
          <input className="field" style={{ width: 260 }} placeholder="C:\Program Files\Java\bin\java.exe" defaultValue={s.javaPath ?? ''} onBlur={e => { if (e.target.value.trim() !== (s.javaPath ?? '')) commit('javaPath', e.target.value) }} />
        </div>
        <div className="row"><div><b>Папка данных игры</b><span className="hint" style={fieldError.gameDir ? { color: '#ff8a82' } : undefined}>{fieldError.gameDir || `Версии, библиотеки, сборки и миры. Сейчас: ${gameRoot || '…'}. Изменение вступает в силу сразу, файлы не переносятся`}</span></div>
          <input className="field" style={{ width: 260 }} placeholder="по умолчанию" defaultValue={s.gameDir} onBlur={e => { if (e.target.value.trim() !== s.gameDir) commit('gameDir', e.target.value) }} />
        </div>
        <div className="row"><div><b>Главное меню Sleep Mode</b><span className="hint">Зимняя тема для сборок с ресурспаками. В Fabric 1.21.1, 26.3, 26.4 и 26.4.1 также меняет расположение кнопок и экран загрузки. Применяется при запуске игры.</span></div>
          <label className="switch"><input type="checkbox" checked={s.sleepMenu !== false} onChange={e => void save({ sleepMenu: e.target.checked })} /><i /></label>
        </div>
        <div className="row"><div><b>Мод скинов в новых сборках</b><span className="hint">В новые и импортированные сборки с Fabric, Forge, NeoForge или Quilt автоматически ставится мод скинов по сети (можно убрать в сборке)</span></div>
          <label className="switch"><input type="checkbox" checked={s.autoSkinMod} onChange={e => void save({ autoSkinMod: e.target.checked })} /><i /></label>
        </div>
        <div className="row"><div><b>Автобуст для слабого компьютера</b><span className="hint">Если ПК слабый, при первом запуске сборки лаунчер сам включит лёгкие настройки графики (один раз, потом решаете вы)</span></div>
          <label className="switch"><input type="checkbox" checked={s.autoBoost} onChange={e => void save({ autoBoost: e.target.checked })} /><i /></label>
        </div>
        <div className="row"><div><b>Копировать миры после игры</b><span className="hint">Резервные копии миров по окончании игры</span></div>
          <label className="switch"><input type="checkbox" checked={s.autoBackup} onChange={e => void save({ autoBackup: e.target.checked })} /><i /></label>
        </div>
        <div className="row"><div><b>Сколько копий хранить</b><span className="hint">{s.backupKeep} на каждый мир</span></div>
          <Range min={1} max={30} value={s.backupKeep} onChange={e => preview({ backupKeep: +e.target.value })} onMouseUp={() => void save({ backupKeep: s.backupKeep })} />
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
      <div className="section-title">ИИ-помощник по крашам</div>
      <AiSettingsPanel />
      <Maintenance />
      <div className="section-title">Удаление</div>
      <div className="panel glass">
        <div className="row"><div><b>Удалить лаунчер полностью</b><span className="hint" style={uninstallError ? { color: '#ff8a82' } : undefined}>{uninstallError || 'Программа, ярлыки, сборки, миры, скриншоты, аккаунты, настройки и кэши — без следов на компьютере'}</span></div>
          <button className="btn danger" onClick={() => { setUninstallError(''); call('app:uninstall').catch((err: Error) => setUninstallError(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))) }}>Удалить</button>
        </div>
      </div>
    </>
  )
}
