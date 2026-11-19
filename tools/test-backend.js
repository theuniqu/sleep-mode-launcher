// node tools/test-backend.js <dataRoot>   — живая проверка Modrinth, модов, статуса.
const mr = require('../src/main/core/modrinth');
const mods = require('../src/main/core/mods');
const game = require('../src/main/core/game');
const loaders = require('../src/main/core/loaders');
const root = process.argv[2];

(async () => {
  const s = await mr.mrSearch({ query: 'sodium', loader: 'fabric', mc: '1.20.1', limit: 3 });
  console.log('Modrinth поиск:', s.total, 'найдено;', s.hits.map(h => `${h.title} (${h.downloads} загрузок, автор ${h.author})`).join(' | '));
  const plan = await mr.mrPlan(s.hits[0].id, { loader: 'fabric', mc: '1.20.1' });
  console.log('План установки:', plan.map(p => p.file + (p.dependency ? ' [зависимость]' : '')).join(', '));
  const done = await mods.installPlan(root, 'modtest', plan, {});
  console.log('Скачано:', done);
  const list = await mods.list(root, 'modtest');
  console.log('Список:', list.map(m => `${m.file} → ${m.info ? m.info.title + ' ' + m.info.version : 'не опознан'}`));
  const f = list[0].file; const off = mods.toggle(root, 'modtest', f); console.log('Отключён:', off); console.log('Включён:', mods.toggle(root, 'modtest', off));
  const upd = await mods.checkUpdates(root, 'modtest', { loader: 'fabric', mc: '1.20.1' });
  console.log('Обновления:', Object.keys(upd).length ? upd : 'нет (стоит последняя)');
  console.log('Forge для 1.20.1:', (await loaders.versionsFor('forge', '1.20.1')).slice(0, 2));
  console.log('NeoForge для 1.21.1:', (await loaders.versionsFor('neoforge', '1.21.1')).slice(0, 2));
  console.log('Статус fabric 1.20.1:', await game.status(root, { versionId: '1.20.1', loader: 'fabric' }));
  console.log('Статус vanilla 1.19.4:', await game.status(root, { versionId: '1.19.4', loader: 'vanilla' }));
})().catch(e => { console.error('ОШИБКА', e); process.exit(1); });
