// node tools/test-export.js <рабочая папка с установленной сборкой instances/pack-test>
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const exp = require('../src/main/core/mrpack-export');
const mrpack = require('../src/main/core/mrpack');
const root = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const listFiles = (d, base = d, o = []) => { if (fs.existsSync(d)) for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? listFiles(p, base, o) : o.push(path.relative(base, p).split(path.sep).join('/')); } return o; };

(async () => {
  const dir = path.join(root, 'instances', 'pack-test');
  fs.writeFileSync(path.join(dir, 'mods', 'my-private-mod.jar'), crypto.randomBytes(5000)); // нет на Modrinth
  fs.mkdirSync(path.join(dir, 'config', 'sub'), { recursive: true }); fs.writeFileSync(path.join(dir, 'config', 'sub', 'x.toml'), 'a=1'); fs.writeFileSync(path.join(dir, 'options.txt'), 'lastServer:secret.example.com\n');
  fs.mkdirSync(path.join(dir, 'saves', 'World'), { recursive: true }); fs.writeFileSync(path.join(dir, 'saves', 'World', 'level.dat'), 'x');
  const inst = { id: 'pack-test', name: 'Тестовая сборка', version: '26.2', loader: 'fabric', loaderVersion: null };
  const out = path.join(root, 'exported.mrpack');
  const r = await exp.exportPack(root, inst, { name: 'Тестовая сборка', version: '1.0.0', summary: 'проверка', includeConfig: true, includeResources: false }, out);
  console.log('  итог:', JSON.stringify(r));
  const zip = new AdmZip(out), names = zip.getEntries().map(e => e.entryName);
  const index = JSON.parse(zip.getEntry('modrinth.index.json').getData().toString('utf8'));
  ok(index.formatVersion === 1 && index.dependencies.minecraft === '26.2' && /^\d/.test(index.dependencies['fabric-loader']), `индекс: Minecraft ${index.dependencies.minecraft}, fabric-loader ${index.dependencies['fabric-loader']}`);
  ok(r.linked >= 40 && index.files.every(f => f.downloads[0].startsWith('https://cdn.modrinth.com/') && f.hashes.sha1 && f.hashes.sha512), `моды ссылками на Modrinth: ${r.linked}, у каждого sha1+sha512`);
  ok(names.includes('overrides/mods/my-private-mod.jar') && r.inArchive >= 1, 'мод, которого нет на Modrinth, положен внутрь архива');
  ok(names.some(n => n === 'overrides/config/sub/x.toml'), 'config со вложенными папками включён');
  ok(!names.some(n => /^overrides\/(options\.txt|saves\/|servers\.dat)|level\.dat|accounts/.test(n)), 'личный options.txt, миры, servers.dat и аккаунты в архив не попали');
  ok(r.size < 5 * 1048576, `размер архива ${(r.size / 1024).toFixed(0)} КБ (без самих модов)`);

  // импорт обратно
  const info = mrpack.readIndex(out);
  ok(info.mc === '26.2' && info.loader === 'fabric', 'импорт читает версию и загрузчик');
  const dest = path.join(root, 'instances', 'pack-import'); fs.rmSync(dest, { recursive: true, force: true });
  const ap = await mrpack.applyPack(info, dest, {});
  const a = listFiles(path.join(dir, 'mods')).sort().join('|'), b = listFiles(path.join(dest, 'mods')).sort().join('|');
  ok(a === b, `после импорта список модов совпадает (${listFiles(path.join(dest, 'mods')).length} шт.)`);
  ok(fs.existsSync(path.join(dest, 'config', 'sub', 'x.toml')), 'config восстановлен');
  ok(!fs.existsSync(path.join(dest, 'options.txt')) && !fs.existsSync(path.join(dest, 'saves')), 'личное в импорт не попало');
})().catch(e => { console.error('ОШИБКА', e); process.exit(1); });
