// Анализ аварийного завершения игры: ищет причину в crash-report и логе, подсказывает, что делать.
import fs from 'node:fs'
import path from 'node:path'
import type { CrashAnalysis, CrashSuspect } from '@shared/ipc'

const JAVA_BY_CLASS: Record<number, number> = { 52: 8, 53: 9, 55: 11, 60: 16, 61: 17, 62: 18, 63: 19, 64: 20, 65: 21, 66: 22, 67: 23, 68: 24, 69: 25 }
const norm = (s: string) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '')
const IGNORE = new Set(['minecraft', 'java', 'fabricloader', 'fabric', 'forge', 'neoforge', 'fml', 'mixin', 'main', 'client'])

/** text — объединённый текст crash-report и хвоста лога; modFiles — имена файлов в папке mods. */
export function analyze(text: string, { code = null, modFiles = [] }: { code?: number | null; modFiles?: string[] } = {}): CrashAnalysis {
  const t = String(text ?? '')
  const hints: string[] = []
  const suspects: CrashSuspect[] = []
  const add = (h: string) => { if (!hints.includes(h)) hints.push(h) }
  const sus = (name: string | undefined, id?: string) => {
    if (!name) return
    const key = id ?? name
    if (!suspects.some(s => norm(s.id) === norm(key))) suspects.push({ name, id: key })
  }

  if (/OutOfMemoryError|Java heap space|GC overhead limit/.test(t)) add('Игре не хватило памяти. Увеличьте оперативную память в настройках сборки или уберите часть модов.')
  const ucv = /UnsupportedClassVersionError[^\n]*?class file version (\d+)/.exec(t)
  if (ucv) { const need = JAVA_BY_CLASS[Number(ucv[1])]; add(`Мод или игра требуют более новую Java${need ? ' (Java ' + need + ')' : ''}. Выберите подходящую Java в настройках сборки или оставьте автоматический выбор.`) }
  if (/Could not find or load main class|NoClassDefFoundError: net\/minecraft|ClassNotFoundException: net\.minecraft/.test(t)) add('Повреждены файлы игры. Запустите диагностику и нажмите «Восстановить файлы».')
  if (/GLFW error|EXCEPTION_ACCESS_VIOLATION|OpenGL|GL_INVALID|Pixel format not accelerated|WGL/.test(t)) add('Похоже на проблему видеодрайвера или графики. Обновите драйвер видеокарты, отключите шейдеры и моды-оптимизаторы графики.')
  if (/Incompatible mods found|requires version|Mod resolution failed|Unmet dependency|Missing or unsupported mandatory dependencies|Mod .* requires/i.test(t)) add('Найдены несовместимые моды или не хватает зависимостей. Проверьте версии модов и их требования (часто нужен Fabric API).')
  if (/Mixin apply failed|InvalidMixinException|MixinTransformerError|Mixin transformation of/.test(t)) add('Ошибка внедрения мода (Mixin): обычно конфликт двух модов или мод не для этой версии игры.')
  if (/NoSuchMethodError|NoSuchFieldError|NoClassDefFoundError|ClassNotFoundException/.test(t) && !hints.some(h => h.includes('Повреждены файлы'))) add('Не найден класс или метод: мод не подходит под эту версию игры или нужен другой мод-библиотека.')
  if (/Exception in thread "main"[^\n]*\n[^\n]*(LoaderException|ModResolutionException|FormattedException)/.test(t)) add('Загрузчик модов не смог собрать набор модов (см. строки об ошибке ниже).')

  // Fabric: «Mod 'X' (id) 1.0 requires version ... of Y»
  for (const m of t.matchAll(/Mod '([^']+)' \(([\w.-]+)\)[^\n]*?(?:requires|conflicts|breaks)/g)) sus(m[1], m[2])
  for (const m of t.matchAll(/\bfrom mod ([\w.-]+)|mod=([\w.-]+)|\[([\w.-]+)\.mixins\.json\]/g)) sus(m[1] ?? m[2] ?? m[3])
  // Forge/NeoForge: «Suspected Mods:\n  Name (modid)»
  const sm = /Suspected Mods?:\s*\n((?:[ \t]+[^\n]+\n?)+)/.exec(t)
  if (sm) for (const l of sm[1]!.split('\n')) { const m = /^(.+?)\s*\(([\w.-]+)\)/.exec(l.trim()); if (m && !/^none$/i.test(m[1]!)) sus(m[1], m[2]) }

  // привязка подозреваемых к файлам
  for (const s of suspects) {
    const id = norm(s.id); const nm = norm(s.name)
    const f = modFiles.find(x => { const n = norm(x.replace(/\.jar(\.disabled)?$/, '')); return n.includes(id) || (nm.length > 3 && n.includes(nm)) })
    if (f) s.file = f
  }
  const list = suspects.filter(s => !IGNORE.has(norm(s.id))).slice(0, 8)

  const desc = /Description:\s*([^\n]+)/.exec(t)?.[1]
  const exc = /^(?:Caused by: )?((?:[\w$]+\.)+[\w$]*(?:Exception|Error))(?::\s*([^\n]*))?/m.exec(t)
  const summary = (desc ?? '') + (exc ? (desc ? ' · ' : '') + exc[1]!.split('.').pop() + (exc[2] ? ': ' + exc[2].slice(0, 160) : '') : '')
  if (!hints.length && code !== null && code !== 0) add(`Игра завершилась с кодом ${code}. Попробуйте отключить недавно добавленные моды или проверить файлы игры.`)
  return { summary: summary.trim(), hints, suspects: list }
}

/** Берёт свежий crash-report (после startedMs) или хвост latest.log. */
export function collect(gameDir: string, startedMs: number): string {
  let text = ''
  try {
    const d = path.join(gameDir, 'crash-reports')
    const f = fs.readdirSync(d).filter(n => /\.txt$/.test(n)).map(n => ({ n, t: fs.statSync(path.join(d, n)).mtimeMs })).filter(x => x.t >= startedMs - 2000).sort((a, b) => b.t - a.t)[0]
    if (f) text += fs.readFileSync(path.join(d, f.n), 'utf8').slice(0, 60000) + '\n'
  } catch { /* отчётов нет */ }
  try { text += fs.readFileSync(path.join(gameDir, 'logs', 'latest.log'), 'utf8').split('\n').slice(-250).join('\n') } catch { /* лога нет */ }
  return text
}
