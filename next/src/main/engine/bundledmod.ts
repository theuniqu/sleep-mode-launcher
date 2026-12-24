// Наши моды, которые лежат внутри лаунчера (Fabric 1.21.1): ставятся в подходящую сборку одним нажатием.
// Нужен Fabric API; если его нет в сборке, докачивается с Modrinth.
import fs from 'node:fs'
import path from 'node:path'
import type { BundledStatus, Instance } from '@shared/ipc'
import * as mods from './mods'
import * as mr from './modrinth'

const API_JAR = /^fabric-api.*\.jar(\.disabled)?$/i
const MC = '1.21.1'
/** Quilt читает Fabric-моды. */
const LOADERS = new Set(['fabric', 'quilt'])

const files = (root: string, id: string): string[] => { try { return fs.readdirSync(mods.modsDir(root, id)) } catch { return [] } }

/** jar — как узнать мод в папке, file — под каким именем ставить. */
export function bundledMod(jar: RegExp, file: string) {
  function status(root: string, inst: Pick<Instance, 'id' | 'loader' | 'mc'>): BundledStatus {
    const reason = !LOADERS.has(inst.loader) ? 'Нужен Fabric (или Quilt)' : inst.mc !== MC ? `Мод сделан под Minecraft ${MC}` : null
    const found = files(root, inst.id).find(f => jar.test(f)) ?? null
    return { supported: reason === null, reason, installed: Boolean(found), enabled: Boolean(found && !found.endsWith('.disabled')), file: found }
  }

  async function install(root: string, inst: Pick<Instance, 'id' | 'loader' | 'mc'>, bundled: string, signal?: AbortSignal): Promise<string[]> {
    const st = status(root, inst)
    if (!st.supported) throw new Error(st.reason ?? 'Сборка не подходит')
    if (st.installed) return []
    const done: string[] = []
    if (!files(root, inst.id).some(f => API_JAR.test(f))) {
      const plan = await mr.plan('fabric-api', { loader: 'fabric', mc: inst.mc }, new Set(), signal)
      done.push(...await mods.installPlan(root, inst.id, plan, { signal }))
    }
    const dir = mods.modsDir(root, inst.id)
    fs.mkdirSync(dir, { recursive: true })
    fs.copyFileSync(bundled, path.join(dir, file))
    done.push(file)
    return done
  }

  /** Убирает только мод; Fabric API остаётся, им могут пользоваться другие моды. */
  function remove(root: string, inst: Pick<Instance, 'id'>): boolean {
    const found = files(root, inst.id).find(f => jar.test(f))
    if (!found) return false
    fs.rmSync(path.join(mods.modsDir(root, inst.id), found), { force: true })
    return true
  }
  return { status, install, remove }
}

export const borya = bundledMod(/^mcfriend.*\.jar(\.disabled)?$/i, 'mcfriend.jar')
export const modSwitch = bundledMod(/^sleepswitch.*\.jar(\.disabled)?$/i, 'sleepswitch.jar')
