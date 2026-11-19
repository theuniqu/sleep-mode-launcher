// Modrinth API v2 (без ключа).
const { fetchJson, UA } = require('./net');

const MR = 'https://api.modrinth.com/v2';
const enc = encodeURIComponent;
const J = o => enc(JSON.stringify(o));

async function post(url, body, signal) {
  const r = await fetch(url, { method: 'POST', signal, headers: { 'User-Agent': UA, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`);
  return r.json();
}

/* ---------------- Modrinth ---------------- */
async function mrSearch({ query = '', loader, mc, category, sort = 'relevance', offset = 0, limit = 20, type = 'mod' }, signal) {
  const facets = [[`project_type:${type}`]];
  if (loader && loader !== 'vanilla' && type === 'mod') facets.push([`categories:${loader}`]);
  if (mc) facets.push([`versions:${mc}`]);
  if (category) facets.push([`categories:${category}`]);
  const r = await fetchJson(`${MR}/search?query=${enc(query)}&facets=${J(facets)}&index=${sort}&offset=${offset}&limit=${limit}`, { signal });
  return {
    total: r.total_hits,
    hits: r.hits.map(h => ({
      source: 'modrinth', id: h.project_id, slug: h.slug, title: h.title, description: h.description, author: h.author,
      icon: h.icon_url, downloads: h.downloads, follows: h.follows, categories: h.display_categories || [], versions: h.versions || [],
      updated: h.date_modified
    }))
  };
}

// Подходящая версия проекта под загрузчик и версию Minecraft.
async function mrVersions(projectId, { loader, mc }, signal) {
  const q = [];
  if (loader && loader !== 'vanilla') q.push(`loaders=${J([loader])}`);
  if (mc) q.push(`game_versions=${J([mc])}`);
  return fetchJson(`${MR}/project/${enc(projectId)}/version${q.length ? '?' + q.join('&') : ''}`, { signal });
}
const primaryFile = v => v.files.find(f => f.primary) || v.files[0];

// Шейдеры и ресурс-паки: один файл .zip под версию игры (без загрузчика и зависимостей).
async function mrPlanFile(projectId, { mc }, signal) {
  const vs = await mrVersions(projectId, { mc }, signal);
  const v = vs.find(x => x.version_type === 'release' && x.files.some(f => /\.zip$/i.test(f.filename))) || vs.find(x => x.files.some(f => /\.zip$/i.test(f.filename)));
  if (!v) throw new Error('Нет файла под версию ' + (mc || '') + ' — попробуйте отключить фильтр «Для выбранной сборки»');
  const f = v.files.find(x => x.primary && /\.zip$/i.test(x.filename)) || v.files.find(x => /\.zip$/i.test(x.filename));
  return [{ projectId, versionId: v.id, name: v.name, version: v.version_number, file: f.filename, url: f.url, sha1: f.hashes.sha1, size: f.size, dependency: false }];
}

// План установки: сам мод + обязательные зависимости (глубина до 3), без повторов и уже стоящих.
async function mrPlan(projectId, { loader, mc }, have = new Set(), signal) {
  const plan = [];
  const walk = async (pid, versionId, depth) => {
    if (have.has(pid) || depth > 3) return;
    have.add(pid);
    let v;
    if (versionId) v = await fetchJson(`${MR}/version/${enc(versionId)}`, { signal });
    else {
      const vs = await mrVersions(pid, { loader, mc }, signal);
      v = vs.find(x => x.version_type === 'release') || vs[0];
    }
    if (!v) { if (depth === 0) throw new Error('Нет версии под ' + (loader || '') + ' ' + (mc || '')); return; }
    const f = primaryFile(v);
    plan.push({ projectId: pid, versionId: v.id, name: v.name, version: v.version_number, file: f.filename, url: f.url, sha1: f.hashes.sha1, size: f.size, dependency: depth > 0 });
    for (const d of v.dependencies || []) if (d.dependency_type === 'required' && d.project_id) await walk(d.project_id, d.version_id, depth + 1);
  };
  await walk(projectId, null, 0);
  return plan;
}

// По хэшам jar-файлов: что это за моды (для названий/иконок).
async function mrIdentify(hashes, signal) {
  if (!hashes.length) return {};
  const vers = await post(`${MR}/version_files`, { hashes, algorithm: 'sha1' }, signal);
  const ids = [...new Set(Object.values(vers).map(v => v.project_id))];
  const projects = ids.length ? await fetchJson(`${MR}/projects?ids=${J(ids)}`, { signal }) : [];
  const byId = Object.fromEntries(projects.map(p => [p.id, p]));
  const out = {};
  for (const [h, v] of Object.entries(vers)) { const p = byId[v.project_id] || {}; out[h] = { projectId: v.project_id, versionId: v.id, title: p.title, icon: p.icon_url, version: v.version_number, slug: p.slug }; }
  return out;
}
// Для экспорта: по sha1 локальных файлов — прямая ссылка Modrinth, sha512 и размер (только найденные).
async function mrFilesBySha1(hashes, signal) {
  const out = {};
  for (let i = 0; i < hashes.length; i += 100) {
    const r = await post(`${MR}/version_files`, { hashes: hashes.slice(i, i + 100), algorithm: 'sha1' }, signal);
    for (const [h, v] of Object.entries(r)) { const f = v.files.find(x => x.hashes.sha1 === h); if (f && /^https:\/\/cdn\.modrinth\.com\//.test(f.url)) out[h] = { url: f.url, sha512: f.hashes.sha512, size: f.size, filename: f.filename }; }
  }
  return out;
}
// Есть ли новее: возвращает {hash: newVersion} только для тех, где обновление есть.
async function mrUpdates(hashes, { loader, mc }, signal) {
  if (!hashes.length) return {};
  const body = { hashes, algorithm: 'sha1' };
  if (loader && loader !== 'vanilla') body.loaders = [loader];
  if (mc) body.game_versions = [mc];
  const r = await post(`${MR}/version_files/update`, body, signal);
  const out = {};
  for (const [h, v] of Object.entries(r)) { const f = primaryFile(v); if (f && f.hashes.sha1 !== h) out[h] = { versionId: v.id, version: v.version_number, file: f.filename, url: f.url, sha1: f.hashes.sha1, size: f.size, projectId: v.project_id }; }
  return out;
}

module.exports = { mrSearch, mrVersions, mrPlan, mrPlanFile, mrFilesBySha1, mrIdentify, mrUpdates };
