// Java Manager: поиск, проверка, установка Eclipse Temurin (Adoptium) с проверкой SHA-256.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const AdmZip = require('adm-zip');
const { fetchJson, downloadFile, hashFile, Tracker } = require('./net');

const OS_ADOPT = { win32: 'windows', darwin: 'mac', linux: 'linux' }[process.platform];
const ARCH_ADOPT = { x64: 'x64', arm64: 'aarch64', ia32: 'x86' }[process.arch];
const EXE = process.platform === 'win32' ? 'java.exe' : 'java';
const runtimesDir = root => path.join(root, 'runtimes');

function parseMajor(v) { // "1.8.0_402" -> 8, "21.0.4" -> 21, "17" -> 17
  const m = String(v).match(/^(\d+)(?:\.(\d+))?/); if (!m) return 0;
  return m[1] === '1' ? +m[2] : +m[1];
}

// Запускает `java -version`, возвращает {ok, major, version, arch}. Проверка работоспособности.
function probe(javaPath, timeoutMs = 8000) {
  return new Promise(resolve => {
    let out = '', done = false;
    const fin = r => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
    let p;
    try { p = spawn(javaPath, ['-version'], { windowsHide: true }); } catch (e) { return resolve({ ok: false, error: e.message }); }
    const t = setTimeout(() => { try { p.kill(); } catch {} fin({ ok: false, error: 'таймаут' }); }, timeoutMs);
    p.stderr.on('data', d => out += d); p.stdout.on('data', d => out += d);
    p.on('error', e => fin({ ok: false, error: e.message }));
    p.on('close', () => {
      const m = out.match(/version "([^"]+)"/);
      fin(m ? { ok: true, version: m[1], major: parseMajor(m[1]), is64: /64-Bit/i.test(out), vendor: (out.match(/^(.*Runtime Environment.*)$/m) || [])[1] || '' } : { ok: false, error: out.trim().slice(0, 200) || 'не похоже на Java' });
    });
  });
}

// Установленные среды лаунчера (папки runtimes/<имя>/bin/java).
async function listInstalled(root) {
  const dir = runtimesDir(root), res = [];
  if (!fs.existsSync(dir)) return res;
  for (const name of fs.readdirSync(dir)) {
    const j = path.join(dir, name, 'bin', EXE);
    if (!fs.existsSync(j)) continue;
    const info = await probe(j);
    res.push({ id: name, path: j, managed: true, ...info });
  }
  return res;
}

// Системные: JAVA_HOME и `java` из PATH (только для выбора вручную / информации).
async function listSystem() {
  const cands = new Set();
  if (process.env.JAVA_HOME) cands.add(path.join(process.env.JAVA_HOME, 'bin', EXE));
  cands.add(EXE);
  const res = [];
  for (const c of cands) { const i = await probe(c); if (i.ok) res.push({ id: 'system:' + c, path: c, managed: false, ...i }); }
  return res;
}

// Проверенная таблица: какая Java нужна. Берём majorVersion из метаданных Minecraft (javaVersion),
// для старых версий без поля — Java 8. Temurin 16 не поддерживается (EOL), заменяется на 17 (обратно совместима).
function requiredMajor(vj) {
  const m = vj.javaVersion && vj.javaVersion.majorVersion;
  if (m) return m === 16 ? 17 : m;
  return 8;
}
// Совместимость установленной Java с требованием: 8 — строго 8 (LaunchWrapper ломается на 9+), 17+ — не ниже нужной.
function compatible(installedMajor, need) { return need <= 8 ? installedMajor === 8 : installedMajor >= need; }

// exact — только нужная версия (Forge/NeoForge капризны к новой Java). Порядок: точное совпадение, затем среда лаунчера, затем меньшая версия.
function pickJava(list, need, exact = false) {
  const ok = list.filter(j => j.ok && (exact ? j.major === need : compatible(j.major, need)) && j.is64 !== false);
  ok.sort((a, b) => (b.major === need) - (a.major === need) || (b.managed === true) - (a.managed === true) || a.major - b.major);
  return ok[0] || null;
}

async function findAsset(major) {
  const url = `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${ARCH_ADOPT}&image_type=jre&os=${OS_ADOPT}&vendor=eclipse`;
  const arr = await fetchJson(url);
  const a = arr && arr[0] && arr[0].binary && arr[0].binary.package;
  if (!a) throw new Error(`Temurin ${major} недоступен для ${OS_ADOPT}/${ARCH_ADOPT}`);
  return { url: a.link, sha256: a.checksum, size: a.size, name: a.name, version: arr[0].version && arr[0].version.semver };
}

// Одновременные вызовы для одной версии Java используют одну установку (общий временный каталог).
const inflight = new Map();
function install(root, major, tracker, signal) {
  const key = root + '|' + major;
  if (inflight.has(key)) return inflight.get(key);
  const p = doInstall(root, major, tracker, signal).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function doInstall(root, major, tracker, signal) {
  const dest = path.join(runtimesDir(root), `temurin-${major}`);
  const existing = path.join(dest, 'bin', EXE);
  if (fs.existsSync(existing)) { const p = await probe(existing); if (p.ok && p.major === major) return { id: 'temurin-' + major, path: existing, ...p }; }
  tracker = tracker || new Tracker();
  tracker.begin('java', `Загрузка Java ${major}`, tracker.javaWeight || 0.2);
  const a = await findAsset(major);
  // Уникальный временный каталог на запуск: параллельные процессы не мешают друг другу.
  const dlRoot = path.join(runtimesDir(root), '_download');
  fs.mkdirSync(dlRoot, { recursive: true });
  for (const n of fs.readdirSync(dlRoot)) { try { if (Date.now() - fs.statSync(path.join(dlRoot, n)).mtimeMs > 864e5) fs.rmSync(path.join(dlRoot, n), { recursive: true, force: true }); } catch {} }
  const tmp = path.join(dlRoot, `${process.pid}-${Date.now().toString(36)}`);
  fs.mkdirSync(tmp, { recursive: true });
  const archive = path.join(tmp, a.name);
  tracker.addWork(1, a.size || 0);
  let okHash = false;
  for (let attempt = 0; attempt < 2 && !okHash; attempt++) { // одна повторная загрузка при несовпадении суммы
    await downloadFile(a.url, archive, { sha256: a.sha256, signal, onBytes: n => tracker.bytes(n), verifyDisk: true });
    okHash = (await hashFile(archive, 'sha256')) === a.sha256.toLowerCase();
    if (!okHash) fs.rmSync(archive, { force: true });
  }
  if (!okHash) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('Контрольная сумма Java не совпала дважды: проверьте антивирус и интернет-соединение'); }
  tracker.file();
  tracker.cur.label = `Распаковка Java ${major}`; tracker.push(true);
  const stage = path.join(tmp, 'x-' + major);
  fs.rmSync(stage, { recursive: true, force: true });
  if (/\.zip$/i.test(a.name)) new AdmZip(archive).extractAllTo(stage, true);
  else await new Promise((res, rej) => spawn('tar', ['-xzf', archive, '-C', (fs.mkdirSync(stage, { recursive: true }), stage)]).on('close', c => c ? rej(new Error('tar failed')) : res()));
  const top = fs.readdirSync(stage).map(n => path.join(stage, n)).find(p => fs.statSync(p).isDirectory());
  let home = top; // macOS: <top>/Contents/Home
  if (process.platform === 'darwin' && fs.existsSync(path.join(top, 'Contents', 'Home'))) home = path.join(top, 'Contents', 'Home');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(home, dest);
  fs.rmSync(tmp, { recursive: true, force: true });
  const p = await probe(path.join(dest, 'bin', EXE));
  if (!p.ok || p.major !== major) { fs.rmSync(dest, { recursive: true, force: true }); throw new Error('Установленная Java не запускается: ' + (p.error || 'версия не совпала')); }
  return { id: 'temurin-' + major, path: path.join(dest, 'bin', EXE), ...p };
}

function remove(root, id) { // только внутри папки runtimes лаунчера
  if (!/^[\w.-]+$/.test(id)) throw new Error('Недопустимое имя среды');
  const dir = path.join(runtimesDir(root), id);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

// Рекомендации по памяти и JVM под версию.
// extra.mods — число модов в сборке: чем больше, тем больше памяти. Потолок: 60% ОЗУ и свободная память минус 1 ГБ.
function recommend(vj, loader, extra = {}) {
  const need = requiredMajor(vj);
  const modded = loader && loader !== 'vanilla';
  const minMb = need <= 8 ? 1024 : 2048;
  const modBump = Math.min(4096, Math.round(((extra.mods || 0) * 24) / 512) * 512);
  const recMb = need <= 8 ? 2048 + Math.min(1024, modBump) : modded ? 4096 + modBump : 4096;
  const totalMb = Math.floor(os.totalmem() / 1048576);
  const jvm = need >= 17
    ? ['-XX:+UseG1GC', '-XX:+ParallelRefProcEnabled', '-XX:MaxGCPauseMillis=200', '-XX:+UnlockExperimentalVMOptions', '-XX:+DisableExplicitGC', '-XX:G1NewSizePercent=30', '-XX:G1ReservePercent=20']
    : ['-XX:+UseG1GC', '-XX:+UnlockExperimentalVMOptions', '-XX:G1NewSizePercent=20', '-XX:G1ReservePercent=20', '-XX:MaxGCPauseMillis=50'];
  return { java: need, minMb, recMb: Math.min(recMb, Math.max(minMb, Math.floor(Math.min(totalMb * 0.6, os.freemem() / 1048576 - 1024) / 512) * 512)), jvm, totalMb };
}

module.exports = { probe, listInstalled, listSystem, requiredMajor, compatible, pickJava, install, remove, recommend, parseMajor, runtimesDir, EXE };
