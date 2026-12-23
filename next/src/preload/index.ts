import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ChannelName, EventName, RendererApi } from '../shared/ipc'

// Интерфейс получает только типизированный вызов и подписку, без доступа к Node.
const api = {
  call: (channel: ChannelName, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args),
  pathFor: (f: File) => webUtils.getPathForFile(f),
  on: (event: EventName, cb: (payload: unknown) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: unknown) => cb(payload)
    ipcRenderer.on(event, handler)
    return () => { ipcRenderer.removeListener(event, handler) }
  }
} as unknown as RendererApi

contextBridge.exposeInMainWorld('api', api)
