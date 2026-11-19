// node tools/test-engine4.js <рабочая папка> — шейдеры, ресурс-паки, профили графики
const fs = require('fs');
const path = require('path');
const mr = require('../src/main/core/modrinth');
const mods = require('../src/main/core/mods');
const gfx = require('../src/main/core/graphics');
const root = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

(async () => {
  for (const [type, sub] of [['shader', 'shaderpacks'], ['resourcepack', 'resourcepacks']]) {
    const s = await mr.mrSearch({ query: '', type, sort: 'downloads', mc: '1.20.1', limit: 3 });
    ok(s.hits.length === 3, `${type}: найдено ${s.total}, топ: ${s.hits.map(h => h.title).join(', ')}`);
    const plan = await mr.mrPlanFile(s.hits[0].id, { mc: '1.20.1' });
    const files = await mods.installPlan(root, 'res-test', plan, { sub, ext: /\.zip$/i });
    const st = fs.statSync(path.join(root, 'instances', 'res-test', sub, files[0]));
    ok(st.size > 1000 && st.size === plan[0].size, `${type}: установлен ${files[0]} (${(st.size / 1048576).toFixed(1)} МБ, sha1 сверен)`);
    ok(mods.listRes(root, 'res-test', type).some(r => r.file === files[0]), `${type}: виден в списке`);
    mods.removeRes(root, 'res-test', type, files[0]);
    ok(!mods.listRes(root, 'res-test', type).length, `${type}: удалён`);
  }
  await mods.installPlan(root, 'res-test', [{ file: 'evil.jar', url: 'https://cdn.modrinth.com/x', size: 1 }], { sub: 'shaderpacks', ext: /\.zip$/i }).then(() => ok(false, 'расширение проверяется'), () => ok(true, 'чужое расширение файла отклонено'));
  await mods.installPlan(root, 'res-test', [{ file: 'a.zip', url: 'https://evil.example.com/a.zip', size: 1 }], { sub: 'shaderpacks', ext: /\.zip$/i }).then(() => ok(false, 'хост проверяется'), () => ok(true, 'недоверенный хост отклонён'));
  try { mods.removeRes(root, 'res-test', 'shader', '../mods'); ok(false, 'путь с .. отклонён'); } catch { ok(true, 'путь с .. отклонён'); }

  // профили графики: слияние с существующим options.txt
  const dir = path.join(root, 'instances', 'gfx-test'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'options.txt'), 'version:3465\nautoJump:false\nrenderDistance:12\nlang:ru_ru\nresourcePacks:["vanilla","file/pack.zip"]\nkey_key.jump:key.keyboard.space\n');
  const n = gfx.apply(root, 'gfx-test', 'low');
  const t1 = fs.readFileSync(path.join(dir, 'options.txt'), 'utf8');
  ok(/renderDistance:6\n/.test(t1) && /particles:2/.test(t1) && /maxFps:60/.test(t1), `профиль «Слабый ПК»: записано параметров ${n}`);
  ok(/lang:ru_ru/.test(t1) && /resourcePacks:\["vanilla","file\/pack.zip"\]/.test(t1) && /autoJump:false/.test(t1) && /key_key.jump:key.keyboard.space/.test(t1), 'чужие настройки (язык, паки, клавиши) сохранены');
  ok((t1.match(/renderDistance:/g) || []).length === 1, 'повторов ключей нет');
  gfx.apply(root, 'gfx-test', 'max'); const t2 = fs.readFileSync(path.join(dir, 'options.txt'), 'utf8');
  ok(/renderDistance:20/.test(t2) && /mipmapLevels:4/.test(t2) && (t2.match(/maxFps:/g) || []).length === 1, 'профиль «Максимум» заменяет значения без дублей');
  try { gfx.apply(root, 'gfx-test', 'ultra'); ok(false, 'неизвестный профиль'); } catch { ok(true, 'неизвестный профиль отклонён'); }
  const r = gfx.recommend(); console.log('  рекомендация для этого ПК:', JSON.stringify(r)); ok(['low', 'medium', 'max'].includes(r.profile), 'рекомендация профиля по железу');
})().catch(e => { console.error('ОШИБКА', e); process.exit(1); });
