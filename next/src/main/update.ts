// Обновление лаунчера в два шага: фоновая загрузка (с прогрессом), затем по кнопке — быстрая подмена app.asar или тихая установка.
import { app } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { IpcEvents, UpdateInfo } from '@shared/ipc'
import * as store from './store'
import { downloadFile, hashFile } from './engine/net'
import * as updater from './engine/updater'
import { buildSwapScript } from './engine/swap'

interface Pending { file: string; version: string; kind: 'asar' | 'exe'; sha256: string | null }

const currentVersion = () => process.env['SML_FAKE_VERSION'] ?? app.getVersion()

export class UpdateService {
  private pending: Pending | null = null
  constructor(private send: <K extends keyof IpcEvents>(event: K, payload: IpcEvents[K]) => void, private quit: () => void) {}

  async check(): Promise<UpdateInfo> {
    const c = await updater.check(store.getSettings().updateRepo, currentVersion(), process.versions.electron)
    return { available: c.available, version: c.version, notes: c.notes, kind: c.asset?.kind ?? null, size: c.asset?.size ?? 0 }
  }

  /** Скачивает обновление с проверкой sha256 (и после записи на диск). Повторный вызов возвращает уже загруженное. */
  async download(): Promise<{ version: string }> {
    const c = await updater.check(store.getSettings().updateRepo, currentVersion(), process.versions.electron)
    if (!c.available || !c.asset) throw new Error('Установлена последняя версия')
    if (this.pending && this.pending.version === c.version && fs.existsSync(this.pending.file)) return { version: c.version }
    const a = c.asset
    if (!a.sha256) throw new Error('У релиза нет контрольной суммы SHA-256 — установка отклонена')
    if (!/^https:\/\/(github\.com|objects\.githubusercontent\.com|api\.github\.com)\//.test(a.url)) throw new Error('Недоверенный источник обновления')
    if (!/^[\w. -]+\.(exe|asar)$/i.test(a.name)) throw new Error('Недопустимое имя файла обновления')
    // Electron считает файлы *.asar архивами и не даёт читать их как обычные — храним под другим именем
    const file = path.join(app.getPath('userData'), 'updates', a.name.replace(/\.asar$/i, '.patch'))
    let got = 0
    let last = 0
    await downloadFile(a.url, file, {
      sha256: a.sha256, verifyDisk: true, retries: 4,
      onBytes: n => { got += n; const now = Date.now(); if (now - last > 150) { last = now; this.send('upd:progress', { got: Math.max(0, got), total: a.size, pct: a.size ? Math.min(99, Math.round((got / a.size) * 100)) : 0 }) } }
    })
    this.pending = { file, version: c.version, kind: a.kind, sha256: a.sha256 }
    this.send('upd:progress', { got: a.size, total: a.size, pct: 100 })
    return { version: c.version }
  }

  async apply(): Promise<{ version: string }> {
    const p = this.pending
    if (!p || !fs.existsSync(p.file)) throw new Error('Обновление ещё не загружено')
    // перед запуском ещё раз проверяем целостность файла
    if (p.sha256 && (await hashFile(p.file, 'sha256')) !== p.sha256.toLowerCase()) {
      try { fs.unlinkSync(p.file) } catch { /* уже удалён */ }
      this.pending = null
      throw new Error('Файл обновления повреждён, нажмите «Обновить» ещё раз')
    }
    const exe = process.execPath
    if (p.kind === 'asar' && app.isPackaged) {
      const cur = path.join(path.dirname(exe), 'resources', 'app.asar')
      const script = path.join(app.getPath('userData'), 'updates', 'apply.cmd')
      fs.mkdirSync(path.dirname(script), { recursive: true })
      fs.writeFileSync(script, buildSwapScript(cur, p.file, exe, process.pid))
      spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    } else {
      // Полный установщик: /S — без окон, --updated — ставится поверх, --force-run — запустить после установки
      spawn(p.file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    }
    this.quit()
    return { version: p.version }
  }
}
