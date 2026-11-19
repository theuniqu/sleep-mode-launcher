// node tools/test-engine3.js <рабочая папка>  — анализ крэшей, диагностика
const crash = require('../src/main/core/crash');
const diag = require('../src/main/core/diag');
const root = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

(async () => {
  const files = ['sodium-fabric-0.5.jar', 'create-1.20.1-0.5.1.jar', 'ModernFix-5.0.jar', 'journeymap.jar'];
  let r = crash.analyze('java.lang.OutOfMemoryError: Java heap space\n\tat foo', { code: 1, modFiles: files });
  ok(r.hints.some(h => h.includes('памяти')), 'OutOfMemory → совет про память');
  r = crash.analyze('Exception in thread "main" java.lang.UnsupportedClassVersionError: x has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version only recognizes class file versions up to 61.0', { modFiles: files });
  ok(r.hints.some(h => h.includes('Java 21')), 'UnsupportedClassVersion (65) → нужна Java 21');
  r = crash.analyze('---- Minecraft Crash Report ----\nDescription: Ticking entity\n\njava.lang.NullPointerException: boom\n\tat x\n\nSuspected Mods: \n\tCreate (create)\n\tModernFix (modernfix)\n', { code: 1, modFiles: files });
  ok(r.suspects.length === 2 && r.suspects.find(s => s.id === 'create').file === 'create-1.20.1-0.5.1.jar' && r.suspects.find(s => s.id === 'modernfix').file === 'ModernFix-5.0.jar', 'Suspected Mods → подозреваемые сопоставлены с файлами');
  ok(r.summary.includes('Ticking entity') && r.summary.includes('NullPointerException'), 'краткая причина: ' + r.summary);
  r = crash.analyze("Incompatible mods found!\n - Mod 'Sodium' (sodium) 0.5 requires version 1.0 or later of mod 'fabric-api'", { modFiles: files });
  ok(r.hints.some(h => h.includes('Fabric API')) && r.suspects.some(s => s.id === 'sodium' && s.file), 'Fabric: несовместимые моды определены');
  r = crash.analyze('org.spongepowered.asm.mixin.transformer.throwables.MixinTransformerError: Mixin apply failed journeymap.mixins.json:Foo from mod journeymap', { modFiles: files });
  ok(r.hints.some(h => h.includes('Mixin')) && r.suspects.some(s => s.id === 'journeymap' && s.file === 'journeymap.jar'), 'Mixin-ошибка → мод journeymap');
  r = crash.analyze('', { code: -1073740791 }); ok(r.hints.length === 1, 'неизвестный код выхода → общий совет');

  const out = await diag.run(root, [{ id: 'x', name: 'Тест', version: '1.20.1', loader: 'forge' }]);
  for (const o of out) console.log(`  [${o.status}] ${o.name}: ${o.detail}`);
  ok(out.some(o => o.id.startsWith('net:') && o.status === 'ok'), 'диагностика связи с сервисами работает');
})().catch(e => { console.error('ОШИБКА', e); process.exit(1); });
