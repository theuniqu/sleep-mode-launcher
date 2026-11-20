// Хранилище пользовательских данных: JSON-файлы в userData, запись атомарная (temp + rename),
// секреты (токены, ключи) шифруются через Electron safeStorage (DPAPI на Windows).
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

function jsonStore(name, defaults) {
  const file = () => path.join(app.getPath('userData'), name);
  let cache = null;
  const read = () => {
    if (cache) return cache;
    try { cache = JSON.parse(fs.readFileSync(file(), 'utf8')); }
    catch (e) {
      if (e.code !== 'ENOENT') { try { fs.copyFileSync(file(), file() + '.broken'); } catch {} } // не теряем повреждённый файл
      cache = typeof defaults === 'function' ? defaults() : JSON.parse(JSON.stringify(defaults));
    }
    return cache;
  };
  const write = (v) => {
    cache = v;
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = file() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(v, null, 2));
    fs.renameSync(tmp, file());
    return v;
  };
  return { read, write, file };
}

const seal = (s) => !s ? '' : safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(String(s)).toString('base64') : 'raw:' + Buffer.from(String(s)).toString('base64');
const unseal = (s) => { if (!s) return ''; try { return s.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(s.slice(4), 'base64')) : Buffer.from(s.slice(4), 'base64').toString(); } catch { return ''; } };

const DEFAULTS = {
  theme: 'dark', wallpaper: 'night', accent: '#D2A6D4', language: 'ru', username: 'Steve',
  selectedVersion: null, selectedLoader: 'vanilla', selectedInstance: null, ramMb: 4096, javaPath: null, jvmArgs: '', gameDir: '',
  msClientId: '', autoRam: true, hideOnLaunch: true, autoBackup: true, backupKeep: 5, animations: true, lowPower: 'auto', bgHue: 300, bgSat: 8, discordRpc: true, discordAppId: '', liveWallpaper: 'off', wallpaperVideo: '', updateRepo: 'theuniqu/sleep-mode-launcher', lastUpdateCheck: 0, skinData: null, skinId: null, lastSeenVersion: null, themePreset: null, lastPlayed: {}, activeAccount: null
};
const settings = jsonStore('settings.json', DEFAULTS);
const instances = jsonStore('instances.json', []);
const accounts = jsonStore('accounts.json', []);
const skins = jsonStore('skins.json', []);

const getSettings = () => ({ ...DEFAULTS, ...settings.read() });
const patchSettings = (p) => settings.write({ ...getSettings(), ...p });
const gameRoot = () => getSettings().gameDir || path.join(app.getPath('userData'), 'game');

module.exports = { settings, instances, accounts, skins, getSettings, patchSettings, gameRoot, seal, unseal, DEFAULTS };
