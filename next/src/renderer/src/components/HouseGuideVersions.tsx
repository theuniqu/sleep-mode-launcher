import { useEffect, useMemo, useRef, useState } from 'react'
import { filterGuideCatalog, type GuideVersion } from '@shared/houseguide'
import { LOADER_NAMES } from '../instanceArt'

const scopes = [['release', 'Релизы'], ['mod', 'С модом'], ['all', 'Все версии']] as const

interface Props {
  rows: GuideVersion[]
  onSelect: (id: string) => void
  value: string
  disabled: boolean
}

export function HouseGuideVersions({ rows, value, disabled, onSelect }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<(typeof scopes)[number][0]>('release')
  const [cursor, setCursor] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const visible = useMemo(() => filterGuideCatalog(rows, query, scope), [rows, query, scope])
  const active = Math.min(cursor, Math.max(0, visible.length - 1))
  const close = () => { setOpen(false); button.current?.focus({ preventScroll: true }) }
  const choose = (row: GuideVersion) => { if (!disabled) onSelect(row.id); close() }

  useEffect(() => {
    if (open) {
      input.current?.focus({ preventScroll: true })
      button.current?.parentElement?.scrollIntoView({ block: 'nearest' })
    }
  }, [open])
  useEffect(() => {
    if (!open || !list.current) return
    const box = list.current
    const item = box.children[active] as HTMLElement | undefined
    if (!item) return
    if (item.offsetTop < box.scrollTop) box.scrollTop = item.offsetTop
    else if (item.offsetTop + item.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = item.offsetTop + item.offsetHeight - box.clientHeight
  }, [active, open, visible])

  return <>
    <button className="hg-picker" ref={button} aria-expanded={open} aria-controls="hg-panel" disabled={disabled}
      onClick={() => {
        if (open) { close(); return }
        const scope = rows.find(v => v.id === value)?.type === 'release' ? 'release' : 'all'
        setScope(scope); setQuery('')
        setCursor(Math.max(0, filterGuideCatalog(rows, '', scope).findIndex(v => v.id === value)))
        setOpen(true)
      }}>
      <span>Версия Minecraft</span><strong>{value}</strong><b aria-hidden>{open ? '⌃' : '⌄'}</b>
    </button>
    {open && <div className="hg-panel" id="hg-panel" onKeyDown={e => {
      if (e.key === 'Escape') { e.stopPropagation(); close() }
    }}>
      <div className="hg-search">
        <input ref={input} placeholder="Найти версию или загрузчик" aria-label="Поиск версии Minecraft" role="combobox"
          aria-expanded={true} aria-controls="hg-list" aria-autocomplete="list"
          aria-activedescendant={visible.length ? 'hg-row-' + active : undefined}
          value={query} onChange={e => { setQuery(e.target.value); setCursor(0) }}
          onKeyDown={e => {
            if (e.key === 'Enter' && visible[active]) { e.preventDefault(); choose(visible[active]); return }
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            e.preventDefault()
            setCursor(Math.max(0, Math.min(visible.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1))))
          }} />
        {scopes.map(([k, title]) => <button key={k} aria-pressed={scope === k}
          onClick={() => { setScope(k); setCursor(0); input.current?.focus({ preventScroll: true }) }}>{title}</button>)}
        <small aria-live="polite">{visible.length}</small>
      </div>
      <div id="hg-list" ref={list} className="hg-list" role="listbox" aria-label="Версии HouseGuide">
        {visible.map((row, i) => <button type="button" className={i === active ? 'highlight' : ''} key={row.id}
          aria-selected={row.id === value} id={'hg-row-' + i} role="option" tabIndex={-1}
          onClick={() => choose(row)}>
          <strong>{row.id}</strong>
          <span>{row.installed && 'Установлено · '}{row.build ? LOADER_NAMES[row.build.loader] + ' · Мод' : row.type === 'release' ? 'Мастерская' : row.type === 'snapshot' ? 'Снапшот' : 'Архив'}</span>
        </button>)}
      </div>
      {!visible.length && <p>Совпадений нет. Измените запрос или выберите «Все версии».</p>}
    </div>}
  </>
}
