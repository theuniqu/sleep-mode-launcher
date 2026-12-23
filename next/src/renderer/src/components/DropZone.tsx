import { useEffect, useRef, useState } from 'react'
import { call } from '../api'

const msg = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** Перетаскивание файлов в окно: .jar попадает в моды выбранной сборки, .mrpack и .zip ставятся как сборка. */
export function DropZone({ onDone }: { onDone: () => void }) {
  const [over, setOver] = useState(false)
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null)
  const depth = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const say = (text: string, bad = false) => { setNote({ text, bad }); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setNote(null), 7000) }

  useEffect(() => window.api.on('app:notice', e => say(e.text)), [])
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setOver(true) }
    const overEv = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault() }
    const leave = (e: DragEvent) => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false) }
    const drop = async (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault(); depth.current = 0; setOver(false)
      const paths = Array.from(e.dataTransfer?.files ?? []).map(f => window.api.pathFor(f)).filter(Boolean)
      if (!paths.length) return
      say('Добавляю…')
      try {
        const r = await call('drop:files', paths)
        if (!r.ok) { say(r.error, true); return }
        const parts: string[] = []
        if (r.mods.length) parts.push(`Модов добавлено: ${r.mods.length}`)
        if (r.imported.length) parts.push(`Сборка установлена: ${r.imported.join(', ')}`)
        if (r.skipped.length) parts.push(`Пропущено: ${r.skipped.join(', ')}`)
        say(parts.join(' · ') || 'Нечего добавлять', !r.mods.length && !r.imported.length)
        onDone()
      } catch (err) { say(msg(err), true) }
    }
    window.addEventListener('dragenter', enter); window.addEventListener('dragover', overEv); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragover', overEv); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop) }
  }, [onDone])

  return (
    <>
      {over && <div className="drop-veil"><div><b>Отпустите, чтобы добавить</b><span>.jar — в моды выбранной сборки · .mrpack и .zip — установить сборку</span></div></div>}
      {note && <div className={`drop-note ${note.bad ? 'bad' : ''}`}>{note.text}</div>}
    </>
  )
}
