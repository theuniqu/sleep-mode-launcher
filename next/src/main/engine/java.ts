// Java Manager: поиск, проверка, установка Eclipse Temurin (Adoptium) с проверкой SHA-256.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import AdmZip from 'adm-zip'
import { fetchJson, downloadFile, hashFile } from './net'
import { Tracker } from './progress'
import type { ResolvedVersion } from './versions'

const OS_ADOPT = ({ win32: 'windows', darwin: 'mac', linux: 'linux' } as Record<string, string>)[process.platform] ?? 'linux'
const ARCH_ADOPT = ({ x64: 'x64', arm64: 'aarch64', ia32: 'x86' } as Record<string, string>)[process.arch] ?? 'x64'
export const JAVA_EXE = process.platform === 'win32' ? 'java.exe' : 'java'
export const runtimesDir = (root: string) => path.join(root, 'runtimes')

export interface JavaProbe { ok: true; version: string; major: number; is64: boolean; vendor: string }
export type JavaProbeResult = JavaProbe | { ok: false; error: string }
export interface JavaInfo extends JavaProbe { id: string; path: string; managed: boolean }

/** "1.8.0_402" → 8, "21.0.4" → 21, "17" → 17. */
export function parseMajor(v: string): number {
  const m = /^(\d+)(?:\.(\d+))?/.exec(String(v))
  if (!m) return 0
  return m[1] === '1' ? Number(m[2]) : Number(m[1])
}

/** Запускает `java -version` и проверяет, что среда работает. */
export function probe(javaPath: string, timeoutMs = 8000): Promise<JavaProbeResult> {
  return new Promise(resolve => {
    let out = ''
    let finished = false
    const finish = (r: JavaProbeResult) => { if (!finished) { finished = true; clearTimeout(timer); resolve(r) } }
    let child: ReturnType<typeof spawn>
    try { child = spawn(javaPath, ['-version'], { windowsHide: true }) } catch (e) { resolve({ ok: false, error: (e as Error).message }); return }
    const timer = setTimeout(() => { try { child.kill() } catch { /* уже завершён */ } finish({ ok: false, error: 'таймаут' }) }, timeoutMs)
    child.stderr?.on('data', d => { out += d }); child.stdout?.on('data', d => { out += d })
    child.on('error', e => finish({ ok: false, error: e.message }))
    child.on('close', () => {
      const m = /version "([^"]+)"/.exec(out)
      finish(m ? { ok: true, version: m[1]!, major: parseMajor(m[1]!), is64: /64-Bit/i.test(out), vendor: /^(.*Runtime Environment.*)$/m.exec(out)?.[1] ?? '' } : { ok: false, error: out.trim().slice(0, 200) || 'не похоже на Java' })
    })
  })
}

/** Среды лаунчера: папки runtimes/<имя>/bin/java. */
export async function listInstalled(root: string): Promise<JavaInfo[]> {
  const dir = runtimesDir(root)
  const res: JavaInfo[] = []
  if (!fs.existsSync(dir)) return res
  for (const name of fs.readdirSync(dir)) {
    const j = path.join(dir, name, 'bin', JAVA_EXE)
    if (!fs.existsSync(j)) continue
    const info = await probe(j)
    if (info.ok) res.push({ id: name, path: j, managed: true, ...info })
  }
  return res
}

/** Системные: JAVA_HOME и `java` из PATH. */
export async function listSystem(): Promise<JavaInfo[]> {
  const cands = new Set<string>()
  if (process.env['JAVA_HOME']) cands.add(path.join(process.env['JAVA_HOME'], 'bin', JAVA_EXE))
  cands.add(JAVA_EXE)
  const res: JavaInfo[] = []
  for (const c of cands) { const i = await probe(c); if (i.ok) res.push({ id: 'system:' + c, path: c, managed: false, ...i }) }
  return res
}

/** Какая Java нужна версии; для старых без поля — Java 8, Temurin 16 заменяется на 17. */
export function requiredMajor(vj: Pick<ResolvedVersion, 'javaVersion'>): number {
  const m = vj.javaVersion?.majorVersion
  if (m) return m === 16 ? 17 : m
  return 8
}

/** 8 — строго 8 (LaunchWrapper ломается на 9+), 17+ — не ниже нужной. */
export const compatible = (installedMajor: number, need: number): boolean => (need <= 8 ? installedMajor === 8 : installedMajor >= need)

/** Порядок: точное совпадение, затем среда лаунчера, затем меньшая версия. exact — только нужная (Forge/NeoForge капризны). */
export function pickJava(list: JavaInfo[], need: number, exact = false): JavaInfo | null {
  const ok = list.filter(j => (exact ? j.major === need : compatible(j.major, need)) && j.is64)
  ok.sort((a, b) => Number(b.major === need) - Number(a.major === need) || Number(b.managed) - Number(a.managed) || a.major - b.major)
  return ok[0] ?? null
}

interface AdoptiumAsset { binary?: { package?: { link: string; checksum: string; size: number; name: string } } }

async function findAsset(major: number) {
  const url = `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${ARCH_ADOPT}&image_type=jre&os=${OS_ADOPT}&vendor=eclipse`
  const arr = await fetchJson<AdoptiumAsset[]>(url)
  const a = arr[0]?.binary?.package
  if (!a) throw new Error(`Temurin ${major} недоступен для ${OS_ADOPT}/${ARCH_ADOPT}`)
  return { url: a.link, sha256: a.checksum, size: a.size, name: a.name }
}

// Параллельные вызовы для одной версии Java используют одну установку.
const inflight = new Map<string, Promise<JavaInfo>>()
export function install(root: string, major: number, tracker: Tracker = new Tracker(), signal?: AbortSignal): Promise<JavaInfo> {
  const key = `${root}|${major}`
  const existing = inflight.get(key)
  if (existing) return existing
  const p = doInstall(root, major, tracker, signal).finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

async function extractTarGz(archive: string, stage: string): Promise<void> {
  fs.mkdirSync(stage, { recursive: true })
  await new Promise<void>((res, rej) => spawn('tar', ['-xzf', archive, '-C', stage]).on('close', c => (c ? rej(new Error('tar failed')) : res())))
}

async function doInstall(root: string, major: number, tracker: Tracker, signal?: AbortSignal): Promise<JavaInfo> {
  const dest = path.join(runtimesDir(root), `temurin-${major}`)
  const existing = path.join(dest, 'bin', JAVA_EXE)
  if (fs.existsSync(existing)) { const p = await probe(existing); if (p.ok && p.major === major) return { id: `temurin-${major}`, path: existing, managed: true, ...p } }
  tracker.begin('java', `Загрузка Java ${major}`, tracker.javaWeight)
  const asset = await findAsset(major)
  const dlRoot = path.join(runtimesDir(root), '_download')
  fs.mkdirSync(dlRoot, { recursive: true })
  for (const n of fs.readdirSync(dlRoot)) { try { if (Date.now() - fs.statSync(path.join(dlRoot, n)).mtimeMs > 864e5) fs.rmSync(path.join(dlRoot, n), { recursive: true, force: true }) } catch { /* занято другим процессом */ } }
  const tmp = path.join(dlRoot, `${process.pid}-${Date.now().toString(36)}`)
  fs.mkdirSync(tmp, { recursive: true })
  const archive = path.join(tmp, asset.name)
  tracker.addWork(1, asset.size)
  let okHash = false
  for (let attempt = 0; attempt < 2 && !okHash; attempt++) { // одна повторная загрузка при несовпадении суммы
    await downloadFile(asset.url, archive, { sha256: asset.sha256, signal, onBytes: n => tracker.bytes(n), verifyDisk: true })
    okHash = (await hashFile(archive, 'sha256')) === asset.sha256.toLowerCase()
    if (!okHash) fs.rmSync(archive, { force: true })
  }
  if (!okHash) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('Контрольная сумма Java не совпала дважды: проверьте антивирус и интернет-соединение') }
  tracker.file()
  tracker.setLabel(`Распаковка Java ${major}`)
  const stage = path.join(tmp, `x-${major}`)
  fs.rmSync(stage, { recursive: true, force: true })
  if (/\.zip$/i.test(asset.name)) new AdmZip(archive).extractAllTo(stage, true)
  else await extractTarGz(archive, stage)
  const top = fs.readdirSync(stage).map(n => path.join(stage, n)).find(p => fs.statSync(p).isDirectory())
  if (!top) throw new Error('Архив Java пуст')
  const home = process.platform === 'darwin' && fs.existsSync(path.join(top, 'Contents', 'Home')) ? path.join(top, 'Contents', 'Home') : top
  fs.rmSync(dest, { recursive: true, force: true })
  fs.renameSync(home, dest)
  fs.rmSync(tmp, { recursive: true, force: true })
  const p = await probe(path.join(dest, 'bin', JAVA_EXE))
  if (!p.ok || p.major !== major) { fs.rmSync(dest, { recursive: true, force: true }); throw new Error('Установленная Java не запускается: ' + (p.ok ? 'версия не совпала' : p.error)) }
  return { id: `temurin-${major}`, path: path.join(dest, 'bin', JAVA_EXE), managed: true, ...p }
}

/** Удаляет среду только внутри папки runtimes лаунчера. */
export function remove(root: string, id: string): boolean {
  if (!/^[\w.-]+$/.test(id)) throw new Error('Недопустимое имя среды')
  const dir = path.join(runtimesDir(root), id)
  if (!fs.existsSync(dir)) return false
  fs.rmSync(dir, { recursive: true, force: true })
  return true
}

export interface Recommendation { java: number; minMb: number; recMb: number; jvm: string[]; totalMb: number }

/** Рекомендации по памяти и JVM; потолок — 60% ОЗУ и свободная память минус 1 ГБ. */
export function recommend(vj: Pick<ResolvedVersion, 'javaVersion'>, loader: string, extra: { mods?: number } = {}): Recommendation {
  const need = requiredMajor(vj)
  const modded = loader !== '' && loader !== 'vanilla'
  const minMb = need <= 8 ? 1024 : 2048
  const modBump = Math.min(4096, Math.round(((extra.mods ?? 0) * 24) / 512) * 512)
  const recMb = need <= 8 ? 2048 + Math.min(1024, modBump) : modded ? 4096 + modBump : 4096
  const totalMb = Math.floor(os.totalmem() / 1048576)
  const jvm = need >= 17
    ? ['-XX:+UseG1GC', '-XX:+ParallelRefProcEnabled', '-XX:MaxGCPauseMillis=200', '-XX:+UnlockExperimentalVMOptions', '-XX:+DisableExplicitGC', '-XX:G1NewSizePercent=30', '-XX:G1ReservePercent=20']
    : ['-XX:+UseG1GC', '-XX:+UnlockExperimentalVMOptions', '-XX:G1NewSizePercent=20', '-XX:G1ReservePercent=20', '-XX:MaxGCPauseMillis=50']
  const cap = Math.floor(Math.min(totalMb * 0.6, os.freemem() / 1048576 - 1024) / 512) * 512
  return { java: need, minMb, recMb: Math.min(recMb, Math.max(minMb, cap)), jvm, totalMb }
}
