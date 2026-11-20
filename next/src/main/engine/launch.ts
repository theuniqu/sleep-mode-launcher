// Сборка команды запуска и процесс игры.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import AdmZip from 'adm-zip'
import { planLibraries, ruleOk, type NativeRef } from './install'
import type { ResolvedVersion } from './versions'

export interface AuthSession { uuid: string; accessToken: string; name?: string }
export interface LaunchOptions {
  username: string
  javaPath: string
  gameDir: string
  ramMb: number
  jvmArgs: string[]
  auth: AuthSession | null
  width?: number
  height?: number
}
export interface LaunchCommand { command: string; args: string[]; cwd: string; uuid: string }

/** UUID офлайн-игрока: так считает сам Minecraft (MD5 от "OfflinePlayer:<ник>", версия 3). */
export function offlineUuid(name: string): string {
  const h = crypto.createHash('md5').update('OfflinePlayer:' + name).digest()
  h[6] = (h[6]! & 0x0f) | 0x30
  h[8] = (h[8]! & 0x3f) | 0x80
  const x = h.toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}

function extractNatives(natives: NativeRef[], dir: string): void {
  fs.mkdirSync(dir, { recursive: true })
  for (const n of natives) {
    if (!fs.existsSync(n.file)) continue
    for (const e of new AdmZip(n.file).getEntries()) {
      if (e.isDirectory || e.entryName.startsWith('META-INF')) continue
      if (n.exclude.some(x => e.entryName.startsWith(x))) continue
      const out = path.join(dir, path.basename(e.entryName))
      if (!fs.existsSync(out)) fs.writeFileSync(out, e.getData())
    }
  }
}

type ArgEntry = string | { rules?: Parameters<typeof ruleOk>[0]; value: string | string[] }

function flatArgs(list: unknown[] | undefined, feats: Record<string, boolean>): string[] {
  const out: string[] = []
  for (const a of (list ?? []) as ArgEntry[]) {
    if (typeof a === 'string') out.push(a)
    else if (ruleOk(a.rules, feats)) out.push(...(Array.isArray(a.value) ? a.value : [a.value]))
  }
  return out
}

export function build(root: string, vj: ResolvedVersion, o: LaunchOptions): LaunchCommand {
  const plan = planLibraries(root, vj)
  const clientJar = path.join(root, 'versions', vj._base, vj._base + '.jar')
  const sep = process.platform === 'win32' ? ';' : ':'
  const nativesDir = path.join(root, 'versions', vj._base, 'natives-' + vj.id)
  if (plan.natives.length) extractNatives(plan.natives, nativesDir); else fs.mkdirSync(nativesDir, { recursive: true })
  const uuid = offlineUuid(o.username)
  const assetsRoot = path.join(root, 'assets')
  const idx = (vj.assetIndex as { id: string } | undefined)?.id ?? ''
  let gameAssets = assetsRoot
  try {
    const j = JSON.parse(fs.readFileSync(path.join(assetsRoot, 'indexes', idx + '.json'), 'utf8')) as { map_to_resources?: boolean; virtual?: boolean }
    if (j.map_to_resources) gameAssets = path.join(o.gameDir, 'resources')
    else if (j.virtual) gameAssets = path.join(assetsRoot, 'virtual', idx)
  } catch { /* индекс ещё не скачан или повреждён — берём общий каталог */ }
  const feats = { has_custom_resolution: Boolean(o.width), is_demo_user: false }
  const token = o.auth?.accessToken ?? '0'
  const vars: Record<string, string> = {
    auth_player_name: o.username, version_name: vj._base, game_directory: o.gameDir, assets_root: assetsRoot, assets_index_name: idx,
    auth_uuid: o.auth?.uuid ?? uuid, auth_access_token: token, auth_session: token, clientid: '0', auth_xuid: '0',
    user_type: o.auth ? 'msa' : 'legacy', user_properties: '{}',
    version_type: (vj['type'] as string | undefined) ?? 'release', natives_directory: nativesDir, launcher_name: 'SleepModeLauncher', launcher_version: '3.0',
    classpath: [...plan.cp, clientJar].join(sep), classpath_separator: sep, library_directory: path.join(root, 'libraries'),
    game_assets: gameAssets, resolution_width: String(o.width ?? 854), resolution_height: String(o.height ?? 480)
  }
  const sub = (s: string) => s.replace(/\$\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k]! : m))

  const jvm = vj.arguments ? flatArgs(vj.arguments.jvm, feats) : ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}']
  if (!jvm.some(a => a.includes('${classpath}'))) jvm.push('-cp', '${classpath}')
  if (!jvm.some(a => a.includes('java.library.path'))) jvm.unshift('-Djava.library.path=${natives_directory}')
  const game = vj.arguments ? flatArgs(vj.arguments.game, feats) : (vj.minecraftArguments ?? '').split(/\s+/).filter(Boolean)
  if (o.width && !game.includes('--width')) game.push('--width', String(o.width), '--height', String(o.height ?? 480))

  const mem = [`-Xmx${o.ramMb}M`, `-Xms${Math.min(512, o.ramMb)}M`]
  const args = [...mem, ...o.jvmArgs, ...jvm.map(sub), String(vj.mainClass), ...game.map(sub)]
  return { command: o.javaPath, args, cwd: o.gameDir, uuid }
}

export interface StartHandlers { onLog: (line: string) => void; onExit: (code: number | null, error?: string) => void }

export function start(cmd: LaunchCommand, { onLog, onExit }: StartHandlers): ChildProcess {
  fs.mkdirSync(cmd.cwd, { recursive: true })
  const p = spawn(cmd.command, cmd.args, { cwd: cmd.cwd, windowsHide: true })
  const pipe = (s: NodeJS.ReadableStream | null) => {
    let buf = ''
    s?.on('data', (d: Buffer) => {
      buf += d
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) { onLog(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1) }
    })
  }
  pipe(p.stdout); pipe(p.stderr)
  p.on('error', e => onExit(-1, e.message))
  p.on('close', code => onExit(code))
  return p
}
