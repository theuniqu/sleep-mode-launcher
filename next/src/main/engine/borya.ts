// Мод «Боря» (друг-компаньон, Fabric 1.21.1): лежит внутри лаунчера и ставится в любую подходящую сборку одним нажатием.
// Нужен Fabric API; если его нет в сборке, докачивается с Modrinth.
import fs from 'node:fs'
import path from 'node:path'
import type { BoryaStatus, Instance } from '@shared/ipc'
import * as mods from './mods'
import * as mr from './modrinth'

const BORYA_JAR = /^mcfriend.*\.jar(\.disabled)?$/i
const API_JAR = /^fabric-api.*\.jar(\.disabled)?$/i
export const MC = '1.21.1'
/** Quilt читает Fabric-моды. */
const LOADERS = new Set(['fabric', 'quilt'])

const files = (root: string, id: string): string[] => { try { return fs.readdirSync(mods.modsDir(root, id)) } catch { return [] } }

export function status(root: string, inst: Pick<Instance, 'id' | 'loader' | 'mc'>): BoryaStatus {
  const reason = !LOADERS.has(inst.loader) ? 'Нужен Fabric (или Quilt)' : inst.mc !== MC ? `Мод сделан под Minecraft ${MC}` : null
  const file = files(root, inst.id).find(f => BORYA_JAR.test(f)) ?? null
  return { supported: reason === null, reason, installed: Boolean(file), enabled: Boolean(file && !file.endsWith('.disabled')), file }
}

export async function install(root: string, inst: Pick<Instance, 'id' | 'loader' | 'mc'>, bundled: string, signal?: AbortSignal): Promise<string[]> {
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
  fs.copyFileSync(bundled, path.join(dir, 'mcfriend.jar'))
  done.push('mcfriend.jar')
  return done
}

/** Убирает только мод; Fabric API остаётся, им могут пользоваться другие моды. */
export function remove(root: string, inst: Pick<Instance, 'id'>): boolean {
  const file = files(root, inst.id).find(f => BORYA_JAR.test(f))
  if (!file) return false
  fs.rmSync(path.join(mods.modsDir(root, inst.id), file), { force: true })
  return true
}
