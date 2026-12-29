import { useState } from 'react'
import type { Instance } from '@shared/ipc'
import { HOUSEGUIDE, LOADER_NAMES } from '../instanceArt'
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
  const { game, selected, label, click } = usePlay()
  const [scene, setScene] = useState(0)
  const [key, title] = gallery[scene]!
  return (
    <section className="hg-project" aria-label="HouseGuide">
      <div className="hg-body">
        <div className="hg-info">
          <div className="hg-edition">СТРОИТЕЛЬСТВО　 /　 1.1.0</div>
          <h3>House<span>Guide</span></h3>
          <p>Выберите дом, настройте комнаты и материалы. Голограмма покажет, куда ставить блоки и сколько их осталось.</p>
          <div className="hg-hints"><kbd>H</kbd> Мастерская <kbd>J</kbd> Слои <kbd>K</kbd> Улучшение</div>
        </div>
        <div className="hg-gallery">
          <img src={images[`../assets/houseguide/${key}.webp`]} alt={title} draggable={false} />
          <div className="hg-tabs" role="group" aria-label="Скриншоты HouseGuide">
            {gallery.map(([id, name], i) => <button key={id} type="button" aria-pressed={i === scene}
              onClick={() => setScene(i)}>{name}</button>)}
          </div>
        </div>
      </div>
      <div className="hg-versions">
        {HOUSEGUIDE.map(({ name, loader, mc }) => {
          const inst = instances.find(i => i.name === name)
          const mismatch = inst && (inst.mc !== mc || inst.loader !== loader)
          const current = inst && selected?.id === inst.id
          const select = () => inst && void save({ selectedInstance: inst.id, selectedVersion: inst.mc, selectedLoader: inst.loader })
          const action = mismatch ? 'К сборкам' : !inst ? 'Установить' : !current ? 'Выбрать' : label === 'Установить' ? 'Установить игру' : label
          return (
            <div className="hg-build" key={name}>
              <div><strong>{LOADER_NAMES[loader]} {mc}</strong>
                <small>{mismatch ? 'Имя занято другой сборкой' : current ? 'Выбрана' : inst ? 'Установлена' : loader === 'fabric' ? 'Fabric API в комплекте' : 'Клиентский мод'}</small>
              </div>
              <button className="btn primary" disabled={!!busy || game.busy}
                onClick={mismatch ? library : !inst ? () => install(name) : current ? click : select}>
                {active === name && busy ? busy : action}
              </button>
            </div>
          )
        })}
      </div>
      {error && HOUSEGUIDE.some(p => p.name === active) && <div role="alert" className="author-err">{error}</div>}
    </section>
  )
}
