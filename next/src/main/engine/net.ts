// Сетевой слой: JSON, скачивание с проверкой хэша, повторы, отмена, прогресс.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const UA = 'SleepModeLauncher/3.0'

export class HttpError extends Error {
  constructor(public status: number, public url: string) { super(`HTTP ${status}: ${url}`) }
}

export const isAbort = (e: unknown, signal?: AbortSignal): boolean =>
  Boolean(signal?.aborted) || (e instanceof Error && (e.name === 'AbortError' || (e as NodeJS.ErrnoException).code === 'ABORT_ERR'))

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

export interface FetchOptions { signal?: AbortSignal; retries?: number }

export async function fetchJson<T = unknown>(url: string, { signal, retries = 3 }: FetchOptions = {}): Promise<T> {
  let last: unknown
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(url, { signal, headers: { 'User-Agent': UA } })
      if (!res.ok) throw new HttpError(res.status, url)
      return (await res.json()) as T
    } catch (e) {
      if (isAbort(e, signal)) throw e
      last = e
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) break // 4xx повторять бессмысленно
      await sleep(400 * (attempt + 1))
    }
  }
  throw last
}

export type HashAlgo = 'sha1' | 'sha256'

export function hashFile(file: string, algo: HashAlgo = 'sha1'): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(algo)
    fs.createReadStream(file).on('data', c => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject)
  })
}

export interface DownloadOptions {
  sha1?: string
  sha256?: string
  signal?: AbortSignal
  retries?: number
  /** Сверять файл с эталоном ещё раз уже после записи на диск. */
  verifyDisk?: boolean
  /** Приращение скачанных байт (при повторе приходит отрицательное). */
  onBytes?: (n: number) => void
}

/**
 * Скачивает файл во временное имя, считает хэш по ходу, при желании сверяет ещё раз с диска и только потом переименовывает.
 * Запись идёт вручную, кусками по 1 МБ, без потоковых труб.
 */
export async function downloadFile(url: string, dest: string, o: DownloadOptions = {}): Promise<void> {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const algo: HashAlgo | null = o.sha256 ? 'sha256' : o.sha1 ? 'sha1' : null
  const want = (o.sha256 ?? o.sha1 ?? '').toLowerCase()
  let last: unknown
  for (let attempt = 0; attempt < (o.retries ?? 3); attempt++) {
    if (o.signal?.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' })
    const part = `${dest}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.part`
    let got = 0
    try {
      const res = await fetch(url, { signal: o.signal, headers: { 'User-Agent': UA } })
      if (!res.ok || !res.body) throw new HttpError(res.status, url)
      const hash = algo ? crypto.createHash(algo) : null
      const fh = await fs.promises.open(part, 'w')
      try {
        let pending: Buffer[] = []
        let pendingLen = 0
        const flush = async () => {
          if (!pendingLen) return
          const buf = Buffer.concat(pending, pendingLen)
          pending = []; pendingLen = 0
          let off = 0
          while (off < buf.length) off += (await fh.write(buf, off, buf.length - off)).bytesWritten
        }
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          if (o.signal?.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' })
          const c = Buffer.from(chunk)
          got += c.length; hash?.update(c); o.onBytes?.(c.length)
          pending.push(c); pendingLen += c.length
          if (pendingLen >= 1 << 20) await flush()
        }
        await flush(); await fh.sync()
      } finally { await fh.close() }
      if (hash && hash.digest('hex') !== want) throw new Error('Контрольная сумма не совпала: ' + path.basename(dest))
      if (algo && o.verifyDisk && (await hashFile(part, algo)) !== want) throw new Error('Файл записан на диск с ошибкой (проверьте антивирус и состояние диска): ' + path.basename(dest))
      fs.renameSync(part, dest)
      return
    } catch (e) {
      try { fs.unlinkSync(part) } catch { /* временного файла может не быть */ }
      if (got) o.onBytes?.(-got)
      if (isAbort(e, o.signal)) throw e
      last = e
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) break
      await sleep(500 * (attempt + 1))
    }
  }
  throw last
}

/** Файл годится, если существует, совпадает по размеру и (при verify) по хэшу. */
export async function fileValid(file: string, ref: { sha1?: string; sha256?: string; size?: number }, verify = false): Promise<boolean> {
  let st: fs.Stats
  try { st = fs.statSync(file) } catch { return false }
  if (ref.size && st.size !== ref.size) return false
  if (verify) {
    if (ref.sha256) return (await hashFile(file, 'sha256')) === ref.sha256.toLowerCase()
    if (ref.sha1) return (await hashFile(file, 'sha1')) === ref.sha1.toLowerCase()
  }
  return st.size > 0 || ref.size === 0
}
