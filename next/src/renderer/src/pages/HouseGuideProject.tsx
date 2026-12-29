import workshopImage from '../assets/houseguide/workshop.png'
import { useMemo, useState } from 'react'
import type { Instance } from '@shared/ipc'
import { HouseGuideVersions } from '../components/HouseGuideVersions'
import { call } from '../api'
import { HOUSEGUIDE, guideCatalog } from '@shared/houseguide'
import { LOADER_NAMES } from '../instanceArt'
import { useSettings } from '../useSettings'
import { usePlay } from '../play'
import '../styles/houseguide.css'

const images = import.meta.glob('../assets/houseguide/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const gallery = [
  ['palette', 'Мастерская'], ['harbor', 'Дом рыбака'], ['japan', 'Дом у сакуры'],
  ['villa', 'Вилла'], ['manor', 'Усадьба']
] as const

interface Props {
  instances: Instance[]
  install: (name: string) => void
  library: () => void
  busy: string | null
  active: string
  error: string
}

export function HouseGuideProject({ instances, install, library, busy, active, error }: Props) {
  const { save } = useSettings()
  const { game, selected, label, click, versions } = usePlay()
  const rows = useMemo(() => guideCatalog(versions?.versions ?? [], instances), [versions, instances])
  const [choice, setChoice] = useState(() => localStorage.getItem('hg.mc') || selected?.mc || '1.21.1')
  const row = rows.find(v => v.id === choice) ?? rows.find(v => v.id === '1.21.1')!
  const { build, installed: inst } = row
  const mismatch = !inst && instances.some(i => i.name === build?.name)
  const current = inst && selected?.id === inst.id
  const select = () => inst && void save({ selectedInstance: inst.id, selectedVersion: inst.mc, selectedLoader: inst.loader })
  const action = mismatch ? 'К сборкам' : !inst ? 'Установить' : !current ? 'Выбрать' : label === 'Установить' ? 'Установить игру' : label
  const [opening, setOpening] = useState(false)
  const [message, setMessage] = useState('')
  async function workshop() {
    setMessage('')
    setOpening(true)
    try {
      const result = await call('houseguide:open', row.id)
      setMessage(result.ok ? 'Мастерская открыта в отдельном окне' : result.error)
    } catch { setMessage('Не удалось запустить мастерскую') }
    finally { setOpening(false) }
  }
  const [scene, setScene] = useState(0)
  const [key, title] = gallery[scene]!
  return (
    <section className="hg-project" aria-label="HouseGuide">
      <div className="hg-body">
        <div className="hg-info">
          <div className="hg-edition">СТРОИТЕЛЬСТВО　 /　 1.1.0</div>
          <h3>House<span>Guide</span></h3>
          {build ? <>
          <p>Выберите дом, настройте комнаты и материалы. Голограмма покажет, куда ставить блоки и сколько их осталось.</p>
          <div className="hg-hints"><kbd>H</kbd> Мастерская <kbd>J</kbd> Слои <kbd>K</kbd> Улучшение</div>
          </> : <>
            <p>Соберите дом в отдельном окне рядом с игрой. Вращайте модель, листайте слои и отмечайте поставленные блоки.</p>
            <div className="hg-hints">{row.type === 'release' ? 'План и материалы · Без голограммы' : 'Эскиз с базовой палитрой · Без голограммы'}</div>
          </>}
        </div>
        <div className="hg-gallery">
          <img src={!build && scene === 0 ? workshopImage : images[`../assets/houseguide/${key}.webp`]} alt={title} draggable={false} />
          <div className="hg-tabs" role="group" aria-label="Скриншоты HouseGuide">
            {gallery.map(([id, name], i) => <button key={id} type="button" aria-pressed={i === scene}
              onClick={() => setScene(i)}>{name}</button>)}
          </div>
        </div>
      </div>
      <div className="hg-versions">
        <HouseGuideVersions value={row.id} rows={rows} disabled={!!busy || opening}
          onSelect={id => { setChoice(id); localStorage.setItem('hg.mc', id); setMessage('') }} />
        <div className="hg-build">
          {build ? <>
            <div><strong>{LOADER_NAMES[build.loader]} · Голограмма</strong>
              <small>{mismatch ? 'Имя занято другой сборкой' : current ? 'Выбрана' : inst ? 'Установлена' : 'Клиентский мод'}</small>
            </div>
            <button className="btn primary" disabled={!!busy || game.busy || opening}
              onClick={mismatch ? library : !inst ? () => install(build.name) : current ? click : select}>
              {active === build.name && busy ? busy : action}
            </button>
          </> : <div><strong>Отдельное окно</strong><small>Без установки мода</small></div>}
          <button className={build ? 'hg-extra' : 'btn primary'} disabled={!!busy || opening} onClick={workshop}>
            {opening ? 'Подготовка Java…' : build ? 'Мастерская ↗' : 'Открыть мастерскую ↗'}
          </button>
        </div>
      </div>
      {message && <div className="hg-status" role="status">{message}</div>}
      {error && HOUSEGUIDE.some(p => p.name === active) && <div role="alert" className="author-err">{error}</div>}
    </section>
  )
}
