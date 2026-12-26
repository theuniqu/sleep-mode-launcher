import { useState } from 'react'
import type { Instance } from '@shared/ipc'
import { useSettings } from '../useSettings'
import { usePlay } from '../play'
import '../styles/sleepfx.css'

const fxShots = import.meta.glob('../assets/sleepfx/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const fxScenes = [
  ['RAIN', 'Дождь', 'Капли стекают по стеклу, в лужах дрожат отражения.'],
  ['STORM', 'Гроза', 'Молния на миг освещает низкие тучи и лес под ливнем.'],
  ['SNOW', 'Снег', 'Крупные хлопья кружатся в воздухе, на снегу остаются следы.'],
  ['BLIZZARD', 'Метель', 'Порывы ветра несут снег, за белой пеленой исчезают деревья.'],
  ['HALLOWEEN', 'Хэллоуин', 'Янтарная луна за облаками, туман стелется между деревьями.'],
  ['SPRING', 'Весна', 'Светлая зелень и лепестки в утренней дымке.'],
  ['SUMMER', 'Лето', 'Тёплый свет ложится на траву, в воздухе парят пылинки.'],
  ['AUTUMN', 'Осень', 'Золотые и алые листья ложатся на землю и воду.'],
  ['WINTER', 'Зима', 'Дневной свет сквозь облака, иней на ветвях и мягкие тени на снегу.'],
  ['NIGHT', 'Зимняя ночь', 'Слабое сияние видно только ночью. Его можно отключить в меню «Сезоны».']
] as const

type Props = { updated: boolean; instance?: Instance; install: () => void; busy: string | null; active: boolean; error: string }

export function SleepFxProject({ updated, instance, install, busy, active, error }: Props) {
  const [index, setIndex] = useState(8)
  const [id, title, caption] = fxScenes[index]!
  const { save } = useSettings()
  const { selected, game, label, click } = usePlay()
  const current = instance && selected?.id === instance.id
  const action = !instance ? (active && busy || 'Установить SleepFX')
    : !current ? 'Выбрать сборку'
    : game.busy ? (game.running ? 'Игра запущена' : 'Подготовка…')
    : label === 'Установить' ? 'Установить игру' : label
  const select = () => instance && void save({ selectedInstance: instance.id, selectedVersion: instance.mc, selectedLoader: instance.loader })
  return (
    <section className="fx-project" aria-label="SleepFX">
      <div className="fx-stage">
        <img key={id} src={fxShots[`../assets/sleepfx/${id}.webp`]} alt={title} draggable={false} />
        <div className="fx-details">
          <div className="fx-edition">FABRIC &nbsp;·&nbsp; 1.21.1</div>
          <h3>Sleep<span>FX</span></h3>
          <div className="fx-subtitle">MakeUp Ultra Fast · Complementary Reimagined</div>
          <div className="fx-keys"><kbd>Y</kbd> Погода и сезоны<br /><kbd>O</kbd> Эффекты и шейдеры</div>
          <button className="btn primary" disabled={!!busy || game.busy}
            onClick={!instance ? install : current ? click : select}>
            {action}
          </button>
          {instance && <button className="btn" disabled={!!busy || game.busy} onClick={install}
            style={{ display: 'block', marginTop: 8 }}>{active && busy || (updated ? 'SleepFX обновлён' : 'Обновить SleepFX')}</button>}
        </div>
      </div>
      <div className="fx-scenes" role="group" aria-label="Предпросмотр погоды">
        {fxScenes.map(([key, name], i) => <button key={key} aria-pressed={i === index} onClick={() => setIndex(i)}>{name}</button>)}
      </div>
      <div className="fx-caption" aria-live="polite">{caption}</div>
      {active && error && <div className="author-err">{error}</div>}
    </section>
  )
}
