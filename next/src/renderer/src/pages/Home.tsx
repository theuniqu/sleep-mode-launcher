import { useState } from 'react'
import { call } from '../api'
import type { PageId } from '../components/Sidebar'
import { SkinViewer } from '../skin/SkinViewer'
import { UpdateBanner } from '../components/UpdateBanner'
import { SkinDialog } from '../skin/SkinDialog'
import { STEVE_ID, useActiveSkin } from '../skin/useActiveSkin'
import { usePlay } from '../play'
import { AiCrashHelper } from '../components/AiCrashHelper'
import { CHANGELOG, kindOf, KIND_LABEL } from '../changelog'
import { isFestive, newYearLabel } from '@shared/festive'
import { useSettings } from '../useSettings'
import { AUTHOR_NAMES, LOADER_NAMES, ago, playtime } from '../instanceArt'

const fmtSpeed = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} МБ/с` : `${Math.round(b / 1024)} КБ/с`)
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })

export function Home({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { selected: current, target, state, game, progress, error, crash, label, click, join, cancel, clearCrash } = usePlay()
  const { settings } = useSettings()
  const newYear = isFestive(settings.festive) ? newYearLabel() : null
  const [skinDialog, setSkinDialog] = useState(false)
  const { skin, skins, accounts, reload: reloadSkin } = useActiveSkin()
  const activeAcc = accounts.list.find(a => a.id === accounts.active) ?? null
  const selected = current && !AUTHOR_NAMES.includes(current.name) ? current : null // авторская сборка на главной не показывается
  const preparing = game.busy && !game.running
  const title = selected ? selected.name : `Minecraft ${target?.versionId ?? '…'}`
  const ver = (target?.versionId ?? '').split('.').slice(0, 2).join('.')
  const about = selected
    ? `${playtime(selected.playedMs) === '—' ? 'Ещё не запускалась' : `${playtime(selected.playedMs)} в игре`} · последний запуск: ${ago(selected.lastPlayed)}`
    : current ? 'Запуск выбранной сборки кнопкой слева.' : 'Быстрый запуск без сборки: чистая игра выбранной версии.'

  return (
    <>
      <UpdateBanner />
      <div className="hero2">
        <div className="hero2-grid" />
        <div className="hero2-ver">{ver}</div>
        <div className="hero2-text">
          <div className="tag-row">
            <span className="tag">{target?.versionId ?? '—'}</span>
            <span className="tag">{LOADER_NAMES[target?.loader ?? 'vanilla']}</span>
            {state.state === 'install' && <span className="tag warn">Требуется установка</span>}
            {state.state === 'update' && <span className="tag warn">Есть обновление загрузчика</span>}
            {state.state === 'play' && <span className="tag ok"><i className="dot" /> Готова</span>}
            {newYear && <span className="tag ny"><svg viewBox="0 0 12 12" aria-hidden><path d="M6 1v10M1.7 3.5l8.6 5M10.3 3.5l-8.6 5" /></svg>{newYear}</span>}
          </div>
          <h1>{title}</h1>
          <p>{about}</p>
          <div className="hero2-actions">
            <button className={`btn primary glow ${game.running ? 'stop' : ''}`} onClick={click} disabled={!target || preparing}>{label}&nbsp;→</button>
            {preparing && <button className="btn" onClick={cancel}>Отмена</button>}
            {!preparing && <button className="btn" onClick={() => onNavigate('library')}>Сборки</button>}
            {!game.busy && selected?.servers?.slice(0, 1).map(s => <button key={s.address} className="btn" title={s.address} onClick={() => join(selected, s.address)}>На сервер «{s.name}»</button>)}
          </div>
          {preparing && progress && (
            <div className="hero2-prog">
              <div className="bar"><i style={{ width: `${progress.percent}%` }} /></div>
              <small>{progress.stage}{progress.speed > 0 ? ` · ${fmtSpeed(progress.speed)}` : ''}</small>
            </div>
          )}
          {error && <div className="err-line">{error}</div>}
        </div>
        <div className="hero2-skin">
          <SkinViewer src={skin?.data} slim={skin?.slim} />
          <button className="btn sm" onClick={() => setSkinDialog(true)}>Сменить скин</button>
        </div>
      </div>
      {crash && (
        <div className="panel glass crash">
          <b>Игра завершилась с ошибкой</b>
          {crash.analysis.summary && <div className="muted" style={{ marginTop: 4 }}>{crash.analysis.summary}</div>}
          <ul style={{ margin: '10px 0 0', paddingLeft: 18 }}>{crash.analysis.hints.map(h => <li key={h} style={{ marginBottom: 4 }}>{h}</li>)}</ul>
          {crash.analysis.suspects.length > 0 && (
            <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="muted">Возможно, виноваты моды:</span>
              {crash.analysis.suspects.map(s => (
                <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ flex: 1 }}>{s.name}{s.file ? ` · ${s.file}` : ''}</span>
                  {s.file && crash.instanceId && <button className="btn sm" onClick={async () => { await call('mods:toggle', crash.instanceId!, s.file!); clearCrash() }}>Отключить мод</button>}
                </div>
              ))}
            </div>
          )}
          {crash.instanceId && <AiCrashHelper instanceId={crash.instanceId} onSettings={() => { clearCrash(); onNavigate('settings') }} />}
          <button className="btn sm" style={{ marginTop: 12 }} onClick={clearCrash}>Закрыть</button>
        </div>
      )}
      {skinDialog && <SkinDialog skins={skins} currentId={skin?.id ?? STEVE_ID} accountId={activeAcc?.id ?? null} onClose={changed => { setSkinDialog(false); if (changed) void reloadSkin() }} />}
      <div className="h-row"><span>Что нового</span><button className="link" onClick={() => onNavigate('news')}>Весь журнал →</button></div>
      <div className="news-row">
        {CHANGELOG.slice(0, 4).map((c, i) => {
          const k = kindOf(c)
          const first = (c[k][0] ?? '').replace(/:.*$/, '')
          return (
            <button key={c.version} className={`ncard k-${k} ${i === 0 ? 'first' : ''}`} onClick={() => onNavigate('news')}>
              <div className="nv"><b>{c.version}</b></div>
              <div className="nt"><h4>{first.length > 72 ? `${first.slice(0, 70)}…` : first}</h4><small><span>{fmtDate(c.date)}</span><em>{KIND_LABEL[k]}</em></small></div>
            </button>
          )
        })}
      </div>
    </>
  )
}
