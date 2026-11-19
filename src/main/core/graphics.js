// Профили графики: записывают набор параметров в options.txt сборки (остальные строки файла не трогаются).
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROFILES = {
  low: { // слабый ПК: максимум FPS
    renderDistance: 6, simulationDistance: 5, graphicsMode: 0, fancyGraphics: 'false', maxFps: 60, particles: 2,
    entityShadows: 'false', ao: 'false', mipmapLevels: 0, biomeBlendRadius: 0, entityDistanceScaling: '0.5', enableVsync: 'false'
  },
  medium: { // сбалансированный
    renderDistance: 10, simulationDistance: 8, graphicsMode: 1, fancyGraphics: 'true', maxFps: 120, particles: 1,
    entityShadows: 'true', ao: 'true', mipmapLevels: 2, biomeBlendRadius: 3, entityDistanceScaling: '1.0', enableVsync: 'false'
  },
  max: { // мощный ПК: красота
    renderDistance: 20, simulationDistance: 12, graphicsMode: 1, fancyGraphics: 'true', maxFps: 260, particles: 0,
    entityShadows: 'true', ao: 'true', mipmapLevels: 4, biomeBlendRadius: 7, entityDistanceScaling: '1.5', enableVsync: 'false'
  }
};
const NAMES = { low: 'Слабый ПК', medium: 'Средний', max: 'Максимум' };

// Подсказка по железу: ОЗУ и число потоков процессора.
function recommend() {
  const gb = os.totalmem() / 1073741824, cores = os.cpus().length;
  const profile = gb < 8 || cores <= 4 ? 'low' : gb < 16 || cores <= 8 ? 'medium' : 'max';
  return { profile, ramGb: Math.round(gb), cores };
}

function apply(root, instId, profile) {
  const p = PROFILES[profile]; if (!p) throw new Error('Неизвестный профиль графики');
  const dir = path.join(root, 'instances', instId), file = path.join(dir, 'options.txt');
  fs.mkdirSync(dir, { recursive: true });
  let lines = []; try { lines = fs.readFileSync(file, 'utf8').split(/\r?\n/); } catch {}
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const seen = new Set();
  lines = lines.map(l => { const i = l.indexOf(':'); if (i < 0) return l; const k = l.slice(0, i); if (k in p) { seen.add(k); return `${k}:${p[k]}`; } return l; });
  for (const k of Object.keys(p)) if (!seen.has(k)) lines.push(`${k}:${p[k]}`);
  const tmp = file + '.tmp'; fs.writeFileSync(tmp, lines.join('\n') + '\n'); fs.renameSync(tmp, file);
  return Object.keys(p).length;
}

module.exports = { PROFILES, NAMES, recommend, apply };
