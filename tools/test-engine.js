// Живой тест движка без Electron:  node tools/test-engine.js <dataRoot> <version> [loader] [seconds]
const game = require('../src/main/core/game');
const versions = require('../src/main/core/versions');
const [root, ver, loader = 'vanilla', secs = '25'] = process.argv.slice(2);

(async () => {
  const l = await versions.list(root);
  const by = t => l.versions.filter(v => v.type === t).length;
  console.log(`Каталог: latest=${l.latest.release} snapshot=${l.latest.snapshot} release=${by('release')} snapshot=${by('snapshot')} beta=${by('old_beta')} alpha=${by('old_alpha')}`);
  let lastPct = -1;
  const t0 = Date.now();
  const r = await game.play(root, { versionId: ver, loader, username: 'SleepTest', ramMb: 2048, instanceId: 'test' }, {
    emit: p => { if (p.percent !== lastPct && p.percent % 10 === 0) { lastPct = p.percent; console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${p.percent}% ${p.stage} ${p.filesDone}/${p.files} ${(p.speed / 1048576).toFixed(1)} МБ/с`); } },
    log: s => console.log('  MC>', s.slice(0, 160)),
    exit: (c, e) => console.log('Процесс завершён, код', c, e || '')
  });
  console.log('Запущено на Java', r.java.major, r.java.path, '→', r.versionId);
  setTimeout(() => { console.log('Останавливаю игру после теста'); r.proc.kill(); setTimeout(() => process.exit(0), 1500); }, +secs * 1000);
})().catch(e => { console.error('ОШИБКА:', e.stack || e); process.exit(1); });
