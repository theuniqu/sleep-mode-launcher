// Сборка команды запуска и процесс игры (офлайн-аккаунт).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const AdmZip = require('adm-zip');
const { ruleOk, planLibraries, OS } = require('./install');

function offlineUuid(name) {
  const h = crypto.createHash('md5').update('OfflinePlayer:' + name).digest();
  h[6] = (h[6] & 0x0f) | 0x30; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

function extractNatives(natives, dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const n of natives) {
    if (!fs.existsSync(n.file)) continue;
    for (const e of new AdmZip(n.file).getEntries()) {
      if (e.isDirectory || e.entryName.startsWith('META-INF')) continue;
      if (n.exclude.some(x => e.entryName.startsWith(x))) continue;
      const out = path.join(dir, path.basename(e.entryName));
      if (!fs.existsSync(out)) fs.writeFileSync(out, e.getData());
    }
  }
}

function flatArgs(list, feats) {
  const out = [];
  for (const a of list || []) {
    if (typeof a === 'string') out.push(a);
    else if (ruleOk(a.rules, feats)) out.push(...(Array.isArray(a.value) ? a.value : [a.value]));
  }
  return out;
}

function build(root, vj, o) {
  const plan = planLibraries(root, vj);
  const clientJar = path.join(root, 'versions', vj._base, vj._base + '.jar');
  const sep = process.platform === 'win32' ? ';' : ':';
  const nativesDir = path.join(root, 'versions', vj._base, 'natives-' + vj.id);
  if (plan.natives.length) extractNatives(plan.natives, nativesDir); else fs.mkdirSync(nativesDir, { recursive: true });
  const uuid = offlineUuid(o.username);
  const assetsRoot = path.join(root, 'assets');
  const idx = vj.assetIndex && vj.assetIndex.id;
  let gameAssets = assetsRoot;
  try { const j = JSON.parse(fs.readFileSync(path.join(assetsRoot, 'indexes', idx + '.json'), 'utf8')); if (j.map_to_resources) gameAssets = path.join(o.gameDir, 'resources'); else if (j.virtual) gameAssets = path.join(assetsRoot, 'virtual', idx); } catch {}
  const feats = { has_custom_resolution: !!o.width, is_demo_user: false };
  const vars = {
    auth_player_name: o.username, version_name: vj._base, game_directory: o.gameDir, assets_root: assetsRoot, assets_index_name: idx,
    auth_uuid: o.auth ? o.auth.uuid : uuid, auth_access_token: o.auth ? o.auth.accessToken : '0', auth_session: o.auth ? o.auth.accessToken : '0', clientid: '0', auth_xuid: '0',
    user_type: o.auth ? 'msa' : 'legacy', user_properties: '{}',
    version_type: vj.type || 'release', natives_directory: nativesDir, launcher_name: 'SleepModeLauncher', launcher_version: '1.0',
    classpath: [...plan.cp, clientJar].join(sep), classpath_separator: sep, library_directory: path.join(root, 'libraries'),
    game_assets: gameAssets, resolution_width: String(o.width || 854), resolution_height: String(o.height || 480)
  };
  const sub = s => s.replace(/\$\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

  let jvm = vj.arguments ? flatArgs(vj.arguments.jvm, feats) : ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'];
  if (!jvm.some(a => a.includes('${classpath}'))) jvm.push('-cp', '${classpath}');
  if (!jvm.some(a => a.includes('java.library.path'))) jvm.unshift('-Djava.library.path=${natives_directory}');
  const game = vj.arguments ? flatArgs(vj.arguments.game, feats) : (vj.minecraftArguments || '').split(/\s+/).filter(Boolean);
  if (o.width && !game.includes('--width')) game.push('--width', String(o.width), '--height', String(o.height));

  const mem = [`-Xmx${o.ramMb || 2048}M`, `-Xms${Math.min(512, o.ramMb || 2048)}M`];
  const args = [...mem, ...(o.jvmArgs || []), ...jvm.map(sub), vj.mainClass, ...game.map(sub)];
  return { command: o.javaPath, args, cwd: o.gameDir, uuid };
}

function start(cmd, { onLog, onExit }) {
  fs.mkdirSync(cmd.cwd, { recursive: true });
  const p = spawn(cmd.command, cmd.args, { cwd: cmd.cwd, windowsHide: true });
  const pipe = s => { let buf = ''; s.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { onLog(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1); } }); };
  pipe(p.stdout); pipe(p.stderr);
  p.on('error', e => onExit(-1, e.message));
  p.on('close', code => onExit(code));
  return p;
}

module.exports = { build, start, offlineUuid };
