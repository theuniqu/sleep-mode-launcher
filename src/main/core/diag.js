// Диагностика: связь с сервисами, диск, память, Java, целостность установленных версий.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { UA } = require('./net');
const javaMgr = require('./java');
const versions = require('./versions');
const { planLibraries } = require('./install');

async function ping(name, url) {
  const t0 = Date.now(), ac = new AbortController(), tm = setTimeout(() => ac.abort(), 6000);
  try { const r = await fetch(url, { signal: ac.signal, headers: { 'User-Agent': UA } }); const ms = Date.now() - t0; return { id: 'net:' + name, name: 'Связь: ' + name, status: r.status < 500 ? (ms > 2500 ? 'warn' : 'ok') : 'err', detail: r.status < 500 ? `доступен, ${ms} мс` : 'ошибка сервера ' + r.status }; }
  catch (e) { return { id: 'net:' + name, name: 'Связь: ' + name, status: 'err', detail: ac.signal.aborted ? 'нет ответа за 6 с' : 'недоступен (' + (e.cause && e.cause.code || e.message) + ')' }; }
  finally { clearTimeout(tm); }
}
const gb = (n) => (n / 1073741824).toFixed(1).replace('.', ',') + ' ГБ';

// instances: [{id, name, version, loader}]
async function run(root, instances) {
  const out = [];
  out.push(...await Promise.all([
    ping('Mojang (версии)', 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'),
    ping('Modrinth', 'https://api.modrinth.com/v2/'),
    ping('Java (Adoptium)', 'https://api.adoptium.net/v3/info/available_releases'),
    ping('Ресурсы игры', 'https://resources.download.minecraft.net/'),
  ]));
  // диск и права записи
  try {
    fs.mkdirSync(root, { recursive: true });
    const probe = path.join(root, '.write-test-' + process.pid); fs.writeFileSync(probe, 'x'); fs.rmSync(probe, { force: true });
    out.push({ id: 'dir', name: 'Папка данных', status: 'ok', detail: root });
  } catch (e) { out.push({ id: 'dir', name: 'Папка данных', status: 'err', detail: 'нет прав на запись: ' + e.message }); }
  try { const st = fs.statfsSync(root); const free = st.bavail * st.bsize; out.push({ id: 'disk', name: 'Свободное место', status: free < 1e9 ? 'err' : free < 5e9 ? 'warn' : 'ok', detail: gb(free) + (free < 5e9 ? ' — маловато для игры и ресурсов' : '') }); } catch {}
  const free = os.freemem(), total = os.totalmem();
  out.push({ id: 'ram', name: 'Оперативная память', status: free < 2e9 ? 'warn' : 'ok', detail: `свободно ${gb(free)} из ${gb(total)}` + (free < 2e9 ? ' — закройте лишние программы' : '') });

  // Java
  const installed = await javaMgr.listInstalled(root), system = await javaMgr.listSystem();
  const all = [...installed, ...system].filter(j => j.ok);
  out.push({ id: 'java', name: 'Установленные Java', status: 'ok', detail: all.length ? all.map(j => 'Java ' + j.major).join(', ') : 'нет — нужная скачается автоматически при первом запуске' });

  // целостность установленных версий
  let checked = 0;
  for (const i of instances) {
    let id = i.version;
    try {
      const mark = JSON.parse(fs.readFileSync(path.join(root, 'cache', 'installed', `${i.loader || 'vanilla'}-${i.version}.json`), 'utf8')); id = mark.id;
    } catch { continue; } // не устанавливалась — проверять нечего
    try {
      const vj = await versions.resolve(root, id);
      const need = javaMgr.requiredMajor(vj);
      if (!javaMgr.pickJava(all, need)) out.push({ id: 'jv:' + i.id, name: `Java для «${i.name}»`, status: 'warn', detail: `нужна Java ${need}, подходящей нет — будет скачана при запуске`, fix: { type: 'java', major: need } });
      const plan = planLibraries(root, vj); let bad = 0;
      for (const it of plan.items) { try { const st = fs.statSync(it.dest); if (it.size && st.size !== it.size) bad++; } catch { bad++; } }
      const jar = path.join(root, 'versions', vj._base, vj._base + '.jar'); if (!fs.existsSync(jar)) bad++;
      checked++;
      out.push({ id: 'files:' + i.id, name: `Файлы «${i.name}»`, status: bad ? 'err' : 'ok', detail: bad ? `повреждено или отсутствует файлов: ${bad}` : `${plan.items.length + 1} файлов в порядке`, fix: bad ? { type: 'repair', versionId: i.version, loader: i.loader, instanceId: i.id } : undefined });
    } catch (e) { out.push({ id: 'files:' + i.id, name: `Файлы «${i.name}»`, status: 'err', detail: 'не удалось прочитать данные версии: ' + e.message.slice(0, 80), fix: { type: 'repair', versionId: i.version, loader: i.loader, instanceId: i.id } }); }
  }
  if (!checked) out.push({ id: 'files', name: 'Файлы игры', status: 'ok', detail: 'установленных сборок пока нет' });
  return out;
}

module.exports = { run };
