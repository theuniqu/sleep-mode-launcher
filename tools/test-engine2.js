// node tools/test-engine2.js <рабочая папка>  — копии миров, .mrpack, обновления лаунчера
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const backups = require('../src/main/core/backups');
const mrpack = require('../src/main/core/mrpack');
const mr = require('../src/main/core/modrinth');
const updater = require('../src/main/core/updater');
const root = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

(async () => {
  /* --- копии миров --- */
  const id = 'bk-test', w = path.join(root, 'instances', id, 'saves', 'Мой мир 1');
  fs.mkdirSync(path.join(w, 'region'), { recursive: true });
  fs.writeFileSync(path.join(w, 'level.dat'), 'v1'); fs.writeFileSync(path.join(w, 'region', 'r.0.0.mca'), crypto.randomBytes(200000));
  ok(backups.worlds(root, id).length === 1, 'мир найден (имя с пробелом и кириллицей)');
  const f1 = await backups.create(root, id, 'Мой мир 1');
  ok(backups.backups(root, id).some(b => b.file === f1 && b.size > 1000), 'копия создана: ' + f1);
  fs.writeFileSync(path.join(w, 'level.dat'), 'v2-испорчен'); fs.rmSync(path.join(w, 'region'), { recursive: true });
  await backups.restore(root, id, f1);
  ok(fs.readFileSync(path.join(w, 'level.dat'), 'utf8') === 'v1' && fs.existsSync(path.join(w, 'region', 'r.0.0.mca')), 'восстановление вернуло мир целиком');
  ok(backups.backups(root, id).length >= 2, 'перед восстановлением сделана страховочная копия');
  for (let i = 0; i < 7; i++) { fs.writeFileSync(path.join(w, 'level.dat'), 'x' + i); await new Promise(r => setTimeout(r, 1100)); await backups.create(root, id, 'Мой мир 1', { keep: 3 }); }
  ok(backups.backups(root, id).length === 3, 'ротация: хранится только 3 последние копии');
  await backups.create(root, id, 'Мой мир 1').catch(() => {}); try { await backups.create(root, id, '../evil'); ok(false, 'путь с .. отклонён'); } catch { ok(true, 'путь с .. отклонён'); }

  /* --- .mrpack --- */
  const hits = (await mr.mrSearch({ query: '', type: 'modpack', sort: 'downloads', limit: 6 })).hits;
  let best = null;
  for (const h of hits) { try { const p = await mrpack.fetchPack(root, h.id); const info = mrpack.readIndex(p.file); if (!best || info.index.files.length < best.info.index.files.length) best = { h, info }; } catch (e) { console.log('  пропуск', h.title, e.message.slice(0, 60)); } }
  ok(!!best, 'найдена сборка: ' + (best && best.h.title) + ` (${best && best.info.mc}, ${best && best.info.loader} ${best && best.info.loaderVersion}, файлов: ${best && best.info.index.files.length})`);
  if (best) {
    const dir = path.join(root, 'instances', 'pack-test');
    const r = await mrpack.applyPack(best.info, dir, {});
    const mods = fs.existsSync(path.join(dir, 'mods')) ? fs.readdirSync(path.join(dir, 'mods')).length : 0;
    ok(r.files === best.info.index.files.filter(f => !(f.env && f.env.client === 'unsupported')).length, `скачано файлов: ${r.files}, overrides: ${r.overrides}, модов в папке: ${mods}`);
  }
  try { mrpack.inside(path.join(root, 'x'), '../../evil'); ok(false, 'защита от ../ в .mrpack'); } catch { ok(true, 'защита от ../ в .mrpack'); }
  try { mrpack.inside(path.join(root, 'x'), 'C:\\Windows\\evil'); ok(false, 'защита от абсолютных путей'); } catch { ok(true, 'защита от абсолютных путей'); }

  /* --- обновления лаунчера (локальная заглушка GitHub API) --- */
  const exe = crypto.randomBytes(5000), sha = crypto.createHash('sha256').update(exe).digest('hex');
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/repos/o/r/releases/latest')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ tag_name: 'v1.2.0', body: 'Новое', assets: [{ name: 'Sleep Mode Launcher-Setup-1.2.0.exe', browser_download_url: `http://127.0.0.1:${srv.address().port}/dl.exe`, size: exe.length, digest: 'sha256:' + sha }] })); }
    if (req.url === '/dl.exe') return res.end(exe);
    res.statusCode = 404; res.end();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); process.env.SML_UPDATE_API = `http://127.0.0.1:${srv.address().port}`;
  const c = await updater.check('o/r', '1.0.0'); ok(c.available && c.version === '1.2.0' && c.asset.sha256 === sha, 'проверка обновлений: найдена 1.2.0 при текущей 1.0.0');
  ok(!(await updater.check('o/r', '1.2.0')).available, 'при текущей 1.2.0 обновления нет');
  const f = await updater.download(path.join(root, 'updates'), c.asset); ok(fs.statSync(f).size === exe.length, 'установщик скачан и сверен по SHA-256');
  await updater.download(path.join(root, 'updates'), { ...c.asset, sha256: 'ab'.repeat(32), name: 'bad.exe' }).then(() => ok(false, 'подмена файла отвергнута'), () => ok(true, 'подмена файла (неверный SHA-256) отвергнута'));
  await updater.download(path.join(root, 'updates'), { ...c.asset, sha256: null }).then(() => ok(false, 'релиз без суммы отвергнут'), () => ok(true, 'релиз без суммы отвергнут'));
  srv.close();
})().catch(e => { console.error('ОШИБКА', e); process.exit(1); });
