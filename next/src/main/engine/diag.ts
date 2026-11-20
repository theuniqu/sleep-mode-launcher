// Диагностика: связь с сервисами, диск, память, Java, целостность установленных версий.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DiagItem, Loader } from '@shared/ipc'
import { UA } from './net'
import * as java from './java'
import * as versions from './versions'
import { planLibraries } from './install'

async function ping(name: string, url: string): Promise<DiagItem> {
  const t0 = Date.now()
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), 6000)
  const id = 'net:' + name
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': UA } })
    const ms = Date.now() - t0
    return { id, name: 'Связь: ' + name, status: r.status < 500 ? (ms > 2500 ? 'warn' : 'ok') : 'err', detail: r.status < 500 ? `доступен, ${ms} мс` : 'ошибка сервера ' + r.status }
  } catch (e) {
    const code = ((e as { cause?: { code?: string } }).cause?.code) ?? (e as Error).message
    return { id, name: 'Связь: ' + name, status: 'err', detail: ac.signal.aborted ? 'нет ответа за 6 с' : `недоступен (${code})` }
  } finally { clearTimeout(timer) }
}

const gb = (n: number) => (n / 1073741824).toFixed(1).replace('.', ',') + ' ГБ'

export interface DiagInstance { id: string; name: string; mc: string; loader: Loader }

export async function run(root: string, instances: DiagInstance[], opts: { network?: boolean } = {}): Promise<DiagItem[]> {
  const out: DiagItem[] = []
  if (opts.network !== false) {
    out.push(...await Promise.all([
      ping('Mojang (версии)', 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'),
      ping('Modrinth', 'https://api.modrinth.com/v2/'),
      ping('Java (Adoptium)', 'https://api.adoptium.net/v3/info/available_releases'),
      ping('Ресурсы игры', 'https://resources.download.minecraft.net/')
    ]))
  }
  // диск и права записи
  try {
    fs.mkdirSync(root, { recursive: true })
    const probe = path.join(root, '.write-test-' + process.pid)
    fs.writeFileSync(probe, 'x'); fs.rmSync(probe, { force: true })
    out.push({ id: 'dir', name: 'Папка данных', status: 'ok', detail: root })
  } catch (e) { out.push({ id: 'dir', name: 'Папка данных', status: 'err', detail: 'нет прав на запись: ' + (e as Error).message }) }
  try {
    const st = fs.statfsSync(root)
    const free = st.bavail * st.bsize
    out.push({ id: 'disk', name: 'Свободное место', status: free < 1e9 ? 'err' : free < 5e9 ? 'warn' : 'ok', detail: gb(free) + (free < 5e9 ? ' — маловато для игры и ресурсов' : '') })
  } catch { /* файловая система не отдаёт статистику */ }
  const free = os.freemem()
  out.push({ id: 'ram', name: 'Оперативная память', status: free < 2e9 ? 'warn' : 'ok', detail: `свободно ${gb(free)} из ${gb(os.totalmem())}` + (free < 2e9 ? ' — закройте лишние программы' : '') })

  // Java
  const all = [...(await java.listInstalled(root)), ...(await java.listSystem())]
  out.push({ id: 'java', name: 'Установленные Java', status: 'ok', detail: all.length ? all.map(j => 'Java ' + j.major).join(', ') : 'нет — нужная скачается автоматически при первом запуске' })

  // целостность установленных версий
  let checked = 0
  for (const i of instances) {
    let id: string
    try { id = (JSON.parse(fs.readFileSync(path.join(root, 'cache', 'installed', `${i.loader || 'vanilla'}-${i.mc}.json`), 'utf8')) as { id: string }).id } catch { continue } // не устанавливалась — проверять нечего
    const repair = { type: 'repair' as const, versionId: i.mc, loader: i.loader, instanceId: i.id }
    try {
      const vj = await versions.resolve(root, id)
      const need = java.requiredMajor(vj)
      if (!java.pickJava(all, need)) out.push({ id: 'jv:' + i.id, name: `Java для «${i.name}»`, status: 'warn', detail: `нужна Java ${need}, подходящей нет — будет скачана при запуске` })
      const plan = planLibraries(root, vj)
      let bad = 0
      for (const it of plan.items) { try { if (it.size && fs.statSync(it.dest).size !== it.size) bad++ } catch { bad++ } }
      if (!fs.existsSync(path.join(root, 'versions', vj._base, vj._base + '.jar'))) bad++
      checked++
      out.push({ id: 'files:' + i.id, name: `Файлы «${i.name}»`, status: bad ? 'err' : 'ok', detail: bad ? `повреждено или отсутствует файлов: ${bad}` : `${plan.items.length + 1} файлов в порядке`, fix: bad ? repair : undefined })
    } catch (e) { out.push({ id: 'files:' + i.id, name: `Файлы «${i.name}»`, status: 'err', detail: 'не удалось прочитать данные версии: ' + (e as Error).message.slice(0, 80), fix: repair }) }
  }
  if (!checked) out.push({ id: 'files', name: 'Файлы игры', status: 'ok', detail: 'установленных сборок пока нет' })
  return out
}
