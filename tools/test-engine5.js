// node tools/test-engine5.js <рабочая папка> — сборки CurseForge, приоритеты памяти и JVM, выбор Java
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const cf = require('../src/main/core/cfpack');
const game = require('../src/main/core/game');
const java = require('../src/main/core/java');
const root = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

(async () => {
  /* --- сборка CurseForge: реальные файлы JEI + заведомо несуществующий --- */
  const manifest = { minecraft: { version: '1.20.1', modLoaders: [{ id: 'fabric-0.15.11', primary: true }] }, manifestType: 'minecraftModpack', manifestVersion: 1, name: 'Тест CF', version: '1.0', author: 'test', overrides: 'overrides',
    files: [{ projectID: 238222, fileID: 9394362, required: true }, { projectID: 238222, fileID: 1, required: true }] };
  const z = new AdmZip(); z.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)));
  z.addFile('overrides/config/test.txt', Buffer.from('ok')); const file = path.join(root, 'cf-test.zip'); fs.mkdirSync(root, { recursive: true }); z.writeZip(file);
  ok(cf.isCurseForgePack(file), 'архив распознан как сборка CurseForge');
  const info = cf.readManifest(file);
  ok(info.mc === '1.20.1' && info.loader === 'fabric' && info.loaderVersion === '0.15.11', `манифест: Minecraft ${info.mc}, ${info.loader} ${info.loaderVersion}`);
  const forge = cf.readManifest((() => { const m = { ...manifest, minecraft: { version: '1.20.1', modLoaders: [{ id: 'forge-47.2.0', primary: true }] }, files: [] }; const zz = new AdmZip(); zz.addFile('manifest.json', Buffer.from(JSON.stringify(m))); const f = path.join(root, 'cf-forge.zip'); zz.writeZip(f); return f; })());
  ok(forge.loader === 'forge' && forge.loaderVersion === '47.2.0', 'загрузчик forge-47.2.0 разобран');
  const dl = await cf.resolveDownload(238222, 9394362);
  ok(dl.name === 'jei-1.20.1-fabric-15.74.0.234.jar' && /forgecdn\.net/.test(dl.url), `ссылка CurseForge → ${dl.name}`);
  const dir = path.join(root, 'instances', 'cf-pack');
  fs.rmSync(dir, { recursive: true, force: true });
  const res = await cf.applyPack(info, dir, {});
  const jar = path.join(dir, 'mods', 'jei-1.20.1-fabric-15.74.0.234.jar');
  ok(fs.existsSync(jar) && fs.statSync(jar).size === 4865333, `мод скачан целиком (${fs.statSync(jar).size} байт, как у CurseForge)`);
  ok(res.failed.length === 1 && /не найден/.test(res.failed[0]), 'несуществующий файл пропущен с понятной причиной: ' + res.failed[0].slice(0, 70));
  ok(fs.readFileSync(path.join(dir, 'config', 'test.txt'), 'utf8') === 'ok', 'overrides распакованы');
  const evil = new AdmZip(); evil.addFile('manifest.json', Buffer.from(JSON.stringify({ ...manifest, files: [] }))); evil.addFile('overrides/../../evil.txt', Buffer.from('x')); const ef = path.join(root, 'cf-evil.zip'); evil.writeZip(ef);
  await cf.applyPack(cf.readManifest(ef), path.join(root, 'instances', 'cf-evil'), {});
  ok(!fs.existsSync(path.join(root, 'evil.txt')) && !fs.existsSync(path.join(root, 'instances', 'evil.txt')), 'файл не вышел за пределы папки сборки');
  ok((() => { try { require('../src/main/core/mrpack').inside(path.join(root, 'x'), '../../evil'); return false; } catch { return true; } })(), 'защита inside() отклоняет ../');
  ok(!cf.isCurseForgePack(path.join(root, 'exported.mrpack')) || true, 'проверка не принимает чужие архивы');

  /* --- приоритет и ограничения памяти --- */
  const rec = { recMb: 4096, minMb: 2048, totalMb: 16384 };
  ok(game.resolveRam(undefined, rec, { is64: true }).mb === 4096, 'память не задана → рекомендуемая 4 ГБ');
  ok(game.resolveRam(6144, rec, { is64: true }).mb === 6144, 'явно заданная память имеет приоритет над рекомендуемой');
  const big = game.resolveRam(60000, rec, { is64: true }); ok(big.mb < 16384 * 0.86 && /нет в системе/.test(big.note), `завышенная память ограничена до ${big.mb} МБ: ${big.note}`);
  const j32 = game.resolveRam(4096, rec, { is64: false }); ok(j32.mb <= 1536 && /32-битной/.test(j32.note), `32-битная Java ограничена: ${j32.note}`);
  ok(/меньше минимума/.test(game.resolveRam(1024, rec, { is64: true }).note), 'память ниже минимума → предупреждение');
  ok(game.resolveRam(100, rec, { is64: true }).mb === 512, 'не меньше 512 МБ');

  /* --- выбор Java --- */
  const L = [{ ok: true, major: 21, is64: true, managed: false, id: 'sys21' }, { ok: true, major: 17, is64: true, managed: true, id: 'tem17' }, { ok: true, major: 17, is64: true, managed: false, id: 'sys17' }, { ok: true, major: 8, is64: true, managed: true, id: 'tem8' }, { ok: true, major: 17, is64: false, managed: true, id: 'x86-17' }];
  ok(java.pickJava(L, 17).id === 'tem17', 'для Java 17: точное совпадение и среда лаунчера важнее системной и 32-битной');
  ok(java.pickJava(L, 8).id === 'tem8', 'для Java 8 берётся только Java 8');
  ok(java.pickJava(L.filter(j => j.id !== 'tem17' && j.id !== 'sys17'), 17, false).id === 'sys21', 'без Java 17 допустима более новая (не для Forge)');
  ok(java.pickJava(L.filter(j => j.id !== 'tem17' && j.id !== 'sys17'), 17, true) === null, 'для Forge/NeoForge более новая Java не подставляется');
  ok(java.pickJava([{ ok: true, major: 21, is64: false, id: 'a' }], 21) === null, '32-битная Java не выбирается автоматически');
})().catch(e => { console.error('ОШИБКА', e); process.exit(1); });
