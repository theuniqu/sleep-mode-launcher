// Статус в Discord: где игрок сейчас (лаунчер, подготовка, мир или сервер). Следит за состоянием игровой сессии.
import type { IpcEvents } from '@shared/ipc'
import * as store from './store'
import { APP_ID, DiscordRpc, activityFor, labelFor, trackWhere, type PresenceContext, type Where } from './engine/discord'

export class Presence {
  private rpc = new DiscordRpc()
  private ctx: PresenceContext = { phase: 'idle', appStart: Date.now(), gameStart: 0, label: 'Minecraft', where: null }

  /** Применяет настройки: включает или выключает статус и отправляет актуальную активность. */
  apply(): void {
    try {
      const s = store.getSettings()
      const id = s.discordAppId || APP_ID
      if (!s.discordRpc || !id) return this.rpc.stop()
      this.rpc.start(id)
      this.rpc.setActivity(activityFor(this.ctx))
    } catch { /* статус — украшение, ошибки не мешают */ }
  }

  status(s: IpcEvents['mc:status']): void {
    if (s.state === 'exited') this.ctx = { ...this.ctx, phase: 'idle', where: null }
    else {
      const inst = s.instanceId ? store.instances.read().find(i => i.id === s.instanceId) ?? null : null
      this.ctx = { ...this.ctx, phase: s.state, label: labelFor(inst), gameStart: Date.now(), where: null }
    }
    this.apply()
  }

  line(l: string): void {
    const w: Where | null | undefined = trackWhere(l, this.ctx.where)
    if (w === undefined) return
    this.ctx = { ...this.ctx, where: w }
    this.apply()
  }

  stop(): void { this.rpc.stop() }
}
