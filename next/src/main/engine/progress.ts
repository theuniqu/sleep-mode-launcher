// Прогресс установки и пул параллельных загрузок.
import { downloadFile, fileValid } from './net'

import type { Progress } from '@shared/ipc'
export type { Progress }
export type ProgressEmit = (p: Progress) => void

interface Stage { key: string; label: string; weight: number; files: number; filesDone: number; bytes: number; bytesDone: number }

/** Трекер: этапы с весами, скорость за последние 3 с, число файлов, остаток. */
export class Tracker {
  private done = 0
  private cur: Stage | null = null
  private samples: [number, number][] = []
  private last = 0
  javaWeight = 0.2
  constructor(private emit: ProgressEmit = () => {}) {}

  begin(key: string, label: string, weight: number): void {
    this.done += this.cur?.weight ?? 0
    this.cur = { key, label, weight, files: 0, filesDone: 0, bytes: 0, bytesDone: 0 }
    this.samples = []
    this.push(true)
  }
  setLabel(label: string): void { if (this.cur) { this.cur.label = label; this.push(true) } }
  addWork(files: number, bytes: number): void { if (this.cur) { this.cur.files += files; this.cur.bytes += bytes } }
  bytes(n: number): void {
    if (!this.cur) return
    this.cur.bytesDone += n
    const now = Date.now()
    this.samples.push([now, n])
    while (this.samples.length && now - this.samples[0]![0] > 3000) this.samples.shift()
    this.push()
  }
  file(): void { if (this.cur) { this.cur.filesDone++; this.push() } }
  finish(): void {
    this.done += this.cur?.weight ?? 0
    this.cur = null
    this.emit({ percent: 100, stage: 'Готово', speed: 0, files: 0, filesDone: 0, bytesLeft: 0 })
  }
  push(force = false): void {
    const now = Date.now()
    if (!force && now - this.last < 150) return
    this.last = now
    const c = this.cur
    if (!c) return
    const frac = c.bytes ? Math.max(0, Math.min(1, c.bytesDone / c.bytes)) : c.files ? c.filesDone / c.files : 0
    const speed = this.samples.reduce((s, x) => s + x[1], 0) / 3
    this.emit({ percent: Math.min(99, Math.round((this.done + frac * c.weight) * 100)), stage: c.label, speed, files: c.files, filesDone: c.filesDone, bytesLeft: Math.max(0, c.bytes - c.bytesDone) })
  }
}

export async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>, signal?: AbortSignal): Promise<void> {
  let next = 0
  let failure: unknown = null
  const run = async () => {
    while (failure === null && next < items.length) {
      if (signal?.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' })
      const item = items[next++] as T
      try { await worker(item) } catch (e) { failure ??= e }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  if (failure !== null) throw failure
}

export interface DownloadItem { url: string; dest: string; sha1?: string; sha256?: string; size?: number }

/** Докачивает недостающее или битое; возвращает, сколько файлов пришлось скачать. */
export async function ensureFiles(items: DownloadItem[], tracker: Tracker, { signal, verify = false, concurrency = 8 }: { signal?: AbortSignal; verify?: boolean; concurrency?: number } = {}): Promise<number> {
  const todo: DownloadItem[] = []
  for (const it of items) if (!(await fileValid(it.dest, it, verify))) todo.push(it)
  tracker.addWork(todo.length, todo.reduce((s, x) => s + (x.size ?? 0), 0))
  await runPool(todo, concurrency, async it => {
    await downloadFile(it.url, it.dest, { sha1: it.sha1, sha256: it.sha256, signal, onBytes: n => tracker.bytes(n) })
    tracker.file()
  }, signal)
  return todo.length
}
