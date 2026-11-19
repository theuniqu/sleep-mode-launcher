// Автообновление лаунчера через GitHub Releases (репозиторий задаётся в настройках).
const fs = require('fs');
const path = require('path');
const { fetchJson, downloadFile } = require('./net');

const API = () => process.env.SML_UPDATE_API || 'https://api.github.com';

function cmp(a, b) { // семантическое сравнение версий вида 1.2.3 (префикс v допускается)
  const pa = String(a).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0), pb = String(b).replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

// Возвращает {ok, available, version, notes, asset?}; asset: {name, url, size, sha256}
async function check(repo, current, signal) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new Error('Укажите репозиторий в формате владелец/имя');
  const rel = await fetchJson(`${API()}/repos/${repo}/releases/latest`, { signal });
  const version = String(rel.tag_name || '').replace(/^v/i, '');
  if (!version) throw new Error('В релизе нет тега версии');
  const available = cmp(version, current) > 0;
  const conv = (a, kind) => a ? { name: a.name, url: a.browser_download_url, size: a.size, sha256: (a.digest || '').replace(/^sha256:/, '') || null, kind } : null;
  // Быстрый путь: если у релиза есть app-<версия>-electron<версия Electron>.asar для нашей же версии Electron, меняется только код приложения (мгновенный перезапуск);
  // иначе — полный установщик.
  const patch = (rel.assets || []).find(x => { const m = /^app-[\d.]+-electron([\d.]+)\.asar$/i.exec(x.name); return m && m[1] === process.versions.electron; });
  const full = (rel.assets || []).find(x => /setup.*\.exe$/i.test(x.name));
  const asset = (patch && process.env.SML_NO_PATCH !== '1') ? conv(patch, 'asar') : conv(full, 'exe');
  return { ok: true, available, version, notes: String(rel.body || '').slice(0, 800), asset };
}

// Скачивает установщик в папку обновлений; sha256 обязателен — без него файл не запускаем.
async function download(dir, asset, { signal, onBytes } = {}) {
  if (!asset || !asset.sha256) throw new Error('У релиза нет контрольной суммы SHA-256 — установка отклонена');
  if (!/^https:\/\/(github\.com|objects\.githubusercontent\.com|api\.github\.com)\//.test(asset.url) && !process.env.SML_UPDATE_API) throw new Error('Недоверенный источник обновления');
  if (!/^[\w. -]+\.(exe|asar)$/i.test(asset.name)) throw new Error('Недопустимое имя файла обновления');
  const file = path.join(dir, asset.name.replace(/\.asar$/i, '.patch')); // Electron считает файлы *.asar архивами и не даёт читать их как обычные — храним под другим именем
  await downloadFile(asset.url, file, { sha256: asset.sha256, signal, onBytes, verifyDisk: true, retries: 4 });
  return file;
}

module.exports = { check, download, cmp };
