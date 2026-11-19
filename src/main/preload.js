// Мост рендерер <-> главный процесс: только разрешённые каналы.
const { contextBridge, ipcRenderer } = require('electron');

const INVOKE = new Set([
  'settings:get', 'settings:set', 'versions:list', 'loader:versions', 'loader:minecraft', 'java:list', 'java:probe', 'java:remove', 'java:recommend', 'java:install',
  'game:status', 'inst:list', 'inst:save', 'inst:touch', 'inst:duplicate', 'inst:delete', 'inst:icons', 'inst:openFolder',
  'mc:play', 'mc:cancel', 'mc:stop', 'mc:state',
  'mods:search', 'mods:list', 'mods:toggle', 'mods:remove', 'mods:install', 'mods:updates', 'mods:update',
  'shots:list', 'shots:thumb', 'shots:full', 'shots:delete', 'shots:reveal',
  'acc:list', 'acc:addOffline', 'acc:remove', 'acc:setActive', 'acc:msLogin', 'acc:msCancel',
  'disk:usage', 'app:info', 'app:openDataDir', 'app:openExternal', 'app:pickDir', 'app:pickVideo', 'packs:import', 'packs:export', 'acc:checkClient', 'res:install', 'res:list', 'res:remove', 'gfx:recommend', 'gfx:apply', 'diag:run', 'diag:repair', 'clean:scan', 'clean:run', 'skins:list', 'skins:add', 'skins:rename', 'skins:model', 'skins:delete', 'skins:fetch', 'acc:setSkin',
  'worlds:list', 'worlds:backup', 'worlds:restore', 'worlds:deleteBackup', 'packs:install', 'upd:check', 'upd:download', 'upd:apply'
]);
const EVENTS = new Set(['mc:progress', 'mc:status', 'mods:progress', 'auth:done', 'worlds:backup', 'upd:progress']);

contextBridge.exposeInMainWorld('sml', {
  call: (ch, ...args) => { if (!INVOKE.has(ch)) throw new Error('Канал не разрешён: ' + ch); return ipcRenderer.invoke(ch, ...args); },
  on: (ch, cb) => { if (!EVENTS.has(ch)) throw new Error('Событие не разрешено: ' + ch); const f = (_e, p) => cb(p); ipcRenderer.on(ch, f); return () => ipcRenderer.removeListener(ch, f); }
});
