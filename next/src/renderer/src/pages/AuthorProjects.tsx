import { useEffect, useState } from 'react'
import type { Instance } from '@shared/ipc'
import { call } from '../api'
import { useSettings } from '../useSettings'
import { usePlay } from '../play'
import type { PageId } from '../components/Sidebar'
import { iconUrl, LOADER_NAMES, playtime } from '../instanceArt'
import { HouseGuideProject } from './HouseGuideProject'
import { SleepFxProject } from './SleepFxProject'

/** Авторские проекты: сборки, которые автор лаунчера собрал сам. Сборка находится по имени среди установленных. */
const PROJECTS = [{
  name: 'Sleep Atmosphere',
  icon: 'forest',
  tagline: 'Тёплый ночной лес, уютный дом и тихая красивая картинка',
  about: [
    'Это просто набор модов, который я собрал под свою атмосферную игру. Никакого большого проекта: я подобрал то, что мне самому нравится видеть и слышать в Minecraft, и проверил, что всё это дружит между собой.',
    'Идея простая: уютный лес, дом с мебелью и светом, дикие животные, ферма, подземелья с боссами. Графика красивая, но лёгкая, чтобы собранное шло и на слабом компьютере.'
  ],
  groups: [
    ['Скорость', 'Sodium, Lithium, FerriteCore, Entity Culling, ModernFix и другие: игра работает плавно'],
    ['Атмосфера', 'Terralith, живые звуки, объёмные солнце и луна, шейдеры Complementary Reimagined (на слабом ПК можно переключить на лёгкие MakeUp)'],
    ['Своя погода', 'Мод Sleep Weather: дождь, гроза, снегопад, метель и настоящие сезоны (зимой снег и лёд, урожай растёт по сезону), меню на клавишу Y'],
    ['Уют и декор', 'Мебель, освещение, окна и крыши, спальники и гамаки, кухня и виноделие'],
    ['Рельеф и облака', 'Объёмные облака, ручьи, плавный рельеф из плит, красивые деревья, густые цветы и трава, живые мобы (Fresh Animations)'],
    ['Удобство', 'Сортировка инвентаря, рубка дерева целиком, урожай правой кнопкой, свой лут каждому игроку, плавный подъём по ступенькам'],
    ['Природа и мобы', 'Новые животные и существа, которые оживляют леса и водоёмы'],
    ['Подземелья и бои', 'Новые подземелья, боссы, улучшенная боёвка и артефакты']
  ],
  tags: ['Fabric', 'Minecraft 1.20.1', '114 модов', 'Шейдеры']
},{
  name: 'Sleep Adventures',
  icon: 'trail',
  tagline: 'Медленное уютное выживание на свежей версии игры',
  about: [
    'Вторая сборка: всё то, что не работает на 1.20.1, собрано на новой версии Minecraft 26.3. Та же атмосфера (облака, ручьи, трава, звуки, шейдеры), плюс моды, которые меняют сам темп игры.',
    'Выживание здесь неторопливое: Matcha Flavoured и Genesis делают прогрессию медленнее и вдумчивее, а Voxy даёт огромную дальность прорисовки на мощном компьютере.'
  ],
  groups: [
    ['Темп игры', 'Matcha Flavoured (медленное уютное выживание), Genesis (переработанная прогрессия)'],
    ['Дальность и съёмка', 'Voxy (огромная дальность прорисовки), Flashback (запись и повтор игры), Freecam (свободная камера)'],
    ['Атмосфера', 'Объёмные облака, ручьи, красивые деревья, густая трава и цветы, живые мобы, звуки, ветер, дым костров, шейдеры Complementary'],
    ['Стройка и удобство', "Jake's Build Tools, диагональные заборы и стены, цепи, сортировка инвентаря, рубка дерева целиком, музыка с управлением"]
  ],
  tags: ['Fabric', 'Minecraft 26.3', '76 модов', 'Шейдеры']
}]

export function AuthorProjects({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { settings, save } = useSettings()
  const [list, setList] = useState<Instance[]>([])
  const { reloadInstances } = usePlay()
  const [busy, setBusy] = useState<string | null>(null)
  const [updated, setUpdated] = useState(false)
  const [activeProject, setActiveProject] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { void call('inst:list').then(setList) }, [])
  const install = async (name: string, updateId?: string) => {
    setUpdated(false); setActiveProject(name); setError(''); setBusy('Подготовка…')
    const off = window.api.on('packs:progress', p => setBusy(`${p.stage} · ${p.percent}%`))
    const r = await call('packs:author', name, updateId)
    off(); setBusy(null)
    if (!r.ok) { setError(r.error); return }
    setUpdated(!!updateId); setList(await call('inst:list')); reloadInstances()
    await save({ selectedInstance: r.instance.id, selectedVersion: r.instance.mc, selectedLoader: r.instance.loader })
    if (r.failed.length) setError(`Установлено, но не скачано файлов: ${r.failed.length}. Нажмите «Играть» — недостающее докачается.`)
  }

  return (
    <>
      <div className="page-head">
        <div><h2 className="title">Авторские проекты</h2><div className="muted" style={{ marginTop: 4 }}>Сборки, которые я собрал сам</div></div>
      </div>
      <HouseGuideProject instances={list} install={name => void install(name)} busy={busy} active={activeProject} error={error}
        library={() => onNavigate('library')} />
      <SleepFxProject updated={updated} instance={list.find(i => i.name === 'SleepFX')} install={() => void install('SleepFX', list.find(i => i.name === 'SleepFX')?.id)}
        busy={busy} active={activeProject === 'SleepFX'} error={error} />
      {PROJECTS.map(p => {
        const inst = list.find(i => i.name === p.name) ?? null
        const sel = !!inst && settings.selectedInstance === inst.id
        return (
          <section key={p.name} className="author-card">
            <div className="author-top">
              <img className="author-ico" src={iconUrl({ icon: p.icon })} alt="" draggable={false} />
              <div className="author-head">
                <h3>{p.name}</h3>
                <div className="muted">{p.tagline}</div>
                <div className="author-tags">{p.tags.map(t => <em key={t}>{t}</em>)}</div>
              </div>
              <div className="author-act">
                {inst
                  ? <>
                    <button className="btn primary" disabled={sel} onClick={() => void save({ selectedInstance: inst.id, selectedVersion: inst.mc, selectedLoader: inst.loader })}>{sel ? 'Выбрана' : 'Выбрать сборку'}</button>
                    <button className="btn" onClick={() => onNavigate('library')}>Открыть в «Сборках»</button>
                  </>
                  : <button className="btn primary" disabled={!!busy} onClick={() => void install(p.name)}>{busy && activeProject === p.name ? busy : 'Скачать и установить'}</button>}
              </div>
            </div>
            {error && activeProject === p.name && <div className="author-err">{error}</div>}
            <div className="author-body">
              <div className="author-about">
                <h4>Что это</h4>
                {p.about.map(t => <p key={t}>{t}</p>)}
                {inst && <div className="author-meta">{LOADER_NAMES[inst.loader]} {inst.mc} · в игре {playtime(inst.playedMs)}</div>}
              </div>
              <div className="author-in">
                <h4>Что внутри</h4>
                <ul>{p.groups.map(([a, b]) => <li key={a}><b>{a}</b><span>{b}</span></li>)}</ul>
              </div>
            </div>
          </section>
        )
      })}
    </>
  )
}
