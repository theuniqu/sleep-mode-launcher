import type { ChannelName, IpcChannels } from '@shared/ipc'

/** Типизированный вызов главного процесса. */
export function call<K extends ChannelName>(channel: K, ...args: IpcChannels[K]['args']): Promise<IpcChannels[K]['result']> {
  return window.api.call(channel, ...args)
}
