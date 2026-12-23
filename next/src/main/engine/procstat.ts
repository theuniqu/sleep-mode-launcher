// Замер памяти и загрузки процессора запущенной игры (Windows: через PowerShell, без окон).
import { execFile } from 'node:child_process'
import os from 'node:os'

export interface ProcSample { wsBytes: number; cpuMs: number; at: number }

export function sample(pid: number): Promise<ProcSample | null> {
  return new Promise(resolve => {
    if (!Number.isInteger(pid) || pid <= 0) return resolve(null)
    const script = `$p=Get-Process -Id ${pid} -ErrorAction Stop; [Console]::Out.Write($p.WorkingSet64.ToString()+' '+[int64]$p.TotalProcessorTime.TotalMilliseconds)`
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, timeout: 8000 }, (err, out) => {
      if (err) return resolve(null)
      const m = /^(\d+) (\d+)$/.exec(String(out).trim())
      resolve(m ? { wsBytes: Number(m[1]), cpuMs: Number(m[2]), at: Date.now() } : null)
    })
  })
}

/** Загрузка процессора в процентах от всех ядер между двумя замерами. */
export function cpuPercent(a: ProcSample, b: ProcSample, cores = os.cpus().length): number {
  const wall = b.at - a.at
  if (wall <= 0) return 0
  return Math.max(0, Math.min(100, Math.round(((b.cpuMs - a.cpuMs) / wall / Math.max(1, cores)) * 100)))
}
