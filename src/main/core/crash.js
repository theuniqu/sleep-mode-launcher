// Анализ аварийного завершения игры: ищет причину в crash-report и логе, подсказывает, что делать.
const fs = require('fs');
const path = require('path');

const JAVA_BY_CLASS = { 52: 8, 53: 9, 55: 11, 60: 16, 61: 17, 62: 18, 63: 19, 64: 20, 65: 21, 66: 22, 67: 23, 68: 24, 69: 25 };
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// text — объединённый текст crash-report и хвоста лога; modFiles — имена файлов в папке mods.
function analyze(text, { code = null, modFiles = [] } = {}) {
  const t = String(text || ''), hints = [], suspects = [];
  const add = (h) => { if (!hints.includes(h)) hints.push(h); };
  const sus = (name, id) => { id = id || name; if (!suspects.some(s => norm(s.id) === norm(id))) suspects.push({ name, id }); };

  if (/OutOfMemoryError|Java heap space|GC overhead limit/.test(t)) add('Игре не хватило памяти. Увеличьте оперативную память в настройках сборки или уберите часть модов.');
  const ucv = t.match(/UnsupportedClassVersionError[^\n]*?class file version (\d+)/);
  if (ucv) { const need = JAVA_BY_CLASS[+ucv[1]]; add(`Мод или игра требуют более новую Java${need ? ' (Java ' + need + ')' : ''}. Выберите подходящую Java в настройках сборки или оставьте автоматический выбор.`); }
  if (/Could not find or load main class|NoClassDefFoundError: net\/minecraft|ClassNotFoundException: net\.minecraft/.test(t)) add('Повреждены файлы игры. Откройте настройки сборки → «Проверить и восстановить файлы».');
  if (/GLFW error|EXCEPTION_ACCESS_VIOLATION|OpenGL|GL_INVALID|Pixel format not accelerated|WGL/.test(t)) add('Похоже на проблему видеодрайвера или графики. Обновите драйвер видеокарты, отключите шейдеры и моды-оптимизаторы графики.');
  if (/Incompatible mods found|requires version|Mod resolution failed|Unmet dependency|Missing or unsupported mandatory dependencies|Mod .* requires/i.test(t)) add('Найдены несовместимые моды или не хватает зависимостей. Проверьте версии модов и их требования (часто нужен Fabric API).');
  if (/Mixin apply failed|InvalidMixinException|MixinTransformerError|Mixin transformation of/.test(t)) add('Ошибка внедрения мода (Mixin): обычно конфликт двух модов или мод не для этой версии игры.');
  if (/NoSuchMethodError|NoSuchFieldError|NoClassDefFoundError|ClassNotFoundException/.test(t) && !hints.some(h => h.includes('Повреждены файлы'))) add('Не найден класс или метод: мод не подходит под эту версию игры или нужен другой мод-библиотека.');
  if (/Exception in thread "main"[^\n]*\n[^\n]*(LoaderException|ModResolutionException|FormattedException)/.test(t)) add('Загрузчик модов не смог собрать набор модов (см. строки об ошибке ниже).');

  // Fabric: «Mod 'X' (id) 1.0 requires version ... of Y»
  for (const m of t.matchAll(/Mod '([^']+)' \(([\w.-]+)\)[^\n]*?(?:requires|conflicts|breaks)/g)) sus(m[1], m[2]);
  for (const m of t.matchAll(/\bfrom mod ([\w.-]+)|mod=([\w.-]+)|\[([\w.-]+)\.mixins\.json\]/g)) sus(m[1] || m[2] || m[3]);
  // Forge/NeoForge: «Suspected Mods:\n  Name (modid)»
  const sm = t.match(/Suspected Mods?:\s*\n((?:[ \t]+[^\n]+\n?)+)/);
  if (sm) for (const l of sm[1].split('\n')) { const m = l.trim().match(/^(.+?)\s*\(([\w.-]+)\)/); if (m && !/^none$/i.test(m[1])) sus(m[1], m[2]); }

  // привязка подозреваемых к файлам
  for (const s of suspects) {
    const id = norm(s.id), nm = norm(s.name);
    const f = modFiles.find(x => { const n = norm(x.replace(/\.jar(\.disabled)?$/, '')); return n.includes(id) || (nm.length > 3 && n.includes(nm)); });
    if (f) s.file = f;
  }
  const IGNORE = new Set(['minecraft', 'java', 'fabricloader', 'fabric', 'forge', 'neoforge', 'fml', 'mixin', 'main', 'client']);
  const list = suspects.filter(s => !IGNORE.has(norm(s.id))).slice(0, 8);

  const desc = (t.match(/Description:\s*([^\n]+)/) || [])[1];
  const exc = (t.match(/^(?:Caused by: )?((?:[\w$]+\.)+[\w$]*(?:Exception|Error))(?::\s*([^\n]*))?/m) || []);
  const summary = (desc ? desc : '') + (exc[1] ? (desc ? ' · ' : '') + exc[1].split('.').pop() + (exc[2] ? ': ' + exc[2].slice(0, 160) : '') : '');
  if (!hints.length && code !== null && code !== 0) add(`Игра завершилась с кодом ${code}. Попробуйте отключить недавно добавленные моды или проверить файлы игры.`);
  return { summary: summary.trim(), hints, suspects: list };
}

// Берёт свежий crash-report (после started) или хвост latest.log.
function collect(gameDir, startedMs) {
  let text = '';
  try {
    const d = path.join(gameDir, 'crash-reports');
    const f = fs.readdirSync(d).filter(n => /\.txt$/.test(n)).map(n => ({ n, t: fs.statSync(path.join(d, n)).mtimeMs })).filter(x => x.t >= startedMs - 2000).sort((a, b) => b.t - a.t)[0];
    if (f) text += fs.readFileSync(path.join(d, f.n), 'utf8').slice(0, 60000) + '\n';
  } catch {}
  try { const log = fs.readFileSync(path.join(gameDir, 'logs', 'latest.log'), 'utf8'); text += log.split('\n').slice(-250).join('\n'); } catch {}
  return text;
}

module.exports = { analyze, collect };
