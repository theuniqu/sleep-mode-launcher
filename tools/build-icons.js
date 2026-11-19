// Generates all raster/SVG assets for Sleep Mode Launcher.
// node tools/build-icons.js
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const A = path.join(__dirname, '..', 'assets');
const w = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };

// ---------- Wallpapers (macOS-like soft gradient meshes) ----------
const wallpapers = {
  midnight: { base: '#07081A', blobs: [['#3A3F9E', 18, 22, 46], ['#6B3FA0', 82, 18, 38], ['#0E4A7A', 70, 88, 48], ['#1B1E52', 20, 90, 40]], stars: true },
  dawn:     { base: '#F6E7E1', blobs: [['#FFB7A1', 15, 20, 45], ['#C8B6FF', 85, 25, 42], ['#FFE3B0', 60, 90, 50], ['#A9C8FF', 10, 85, 38]] },
  aurora:   { base: '#03141A', blobs: [['#0FA88B', 25, 30, 42], ['#3B5BDB', 80, 20, 40], ['#7A2FBF', 70, 85, 45], ['#0B6E6E', 12, 85, 38]], stars: true },
  graphite: { base: '#141416', blobs: [['#2C2C34', 20, 20, 50], ['#3A3A44', 85, 30, 45], ['#22222A', 50, 95, 50], ['#4A4A58', 75, 75, 30]] },
  dusk:     { base: '#1A0F2E', blobs: [['#FF7A59', 80, 85, 40], ['#B0368A', 25, 75, 45], ['#3C2A8C', 30, 15, 45], ['#FFB86B', 95, 55, 25]] },
  mist:     { base: '#EEF1F6', blobs: [['#C9D6EA', 20, 25, 50], ['#E3D9F2', 80, 20, 45], ['#D6EEE8', 60, 90, 50], ['#F4E6E0', 10, 85, 35]] },
};
function wallpaperSvg(name, def) {
  const W = 2560, H = 1600;
  let defs = '', body = `<rect width="${W}" height="${H}" fill="${def.base}"/>`;
  def.blobs.forEach(([c, x, y, r], i) => {
    defs += `<radialGradient id="b${i}" cx="${x}%" cy="${y}%" r="${r}%" gradientUnits="objectBoundingBox"><stop offset="0" stop-color="${c}" stop-opacity="0.95"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
    body += `<rect width="${W}" height="${H}" fill="url(#b${i})"/>`;
  });
  if (def.stars) {
    let seed = name.length * 9301;
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    for (let i = 0; i < 140; i++) {
      body += `<circle cx="${(rnd() * W).toFixed(0)}" cy="${(rnd() * H * 0.85).toFixed(0)}" r="${(rnd() * 1.8 + 0.4).toFixed(2)}" fill="#fff" opacity="${(rnd() * 0.55 + 0.1).toFixed(2)}"/>`;
    }
  }
  // fine grain
  defs += `<filter id="g"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0.05 0"/></filter>`;
  body += `<rect width="${W}" height="${H}" filter="url(#g)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs>${defs}</defs>${body}</svg>`;
}

// ---------- Instance icons (glyph on a soft gradient squircle) ----------
const glyphs = {
  cube: '<path d="M32 12 L50 22 L32 32 L14 22Z" fill="#fff"/><path d="M14 22 L32 32 L32 52 L14 42Z" fill="#fff" opacity=".7"/><path d="M32 32 L50 22 L50 42 L32 52Z" fill="#fff" opacity=".45"/>',
  moon: '<mask id="m"><rect width="64" height="64" fill="#fff"/><circle cx="39" cy="25" r="13" fill="#000"/></mask><circle cx="31" cy="32" r="17" fill="#fff" mask="url(#m)"/>',
  pickaxe: '<path d="M14 24 Q32 8 50 24 Q42 20 32 20 Q22 20 14 24Z" fill="#fff"/><rect x="29.5" y="20" width="5" height="32" rx="2.5" fill="#fff" opacity=".75"/>',
  sword: '<path d="M44 12 L52 12 L52 20 L30 42 L22 34Z" fill="#fff"/><path d="M18 34 L30 46" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".8"/><path d="M22 42 L14 50" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".6"/>',
  gem: '<path d="M22 14 H42 L52 26 L32 52 L12 26Z" fill="#fff" opacity=".55"/><path d="M12 26 H52 L32 52Z" fill="#fff" opacity=".85"/><path d="M22 14 L27 26 L32 14 L37 26 L42 14" fill="none" stroke="#fff" stroke-width="1.5" opacity=".9"/>',
  leaf: '<path d="M16 48 Q14 18 48 14 Q50 46 16 48Z" fill="#fff"/><path d="M18 46 Q30 32 42 22" stroke="#000" stroke-opacity=".18" stroke-width="2.5" fill="none" stroke-linecap="round"/>',
  flame: '<path d="M32 10 Q46 26 44 38 Q42 52 32 52 Q20 52 20 40 Q20 30 28 24 Q28 32 33 34 Q36 22 32 10Z" fill="#fff"/>',
  bolt: '<path d="M36 10 L18 36 H31 L27 54 L46 26 H33Z" fill="#fff"/>',
  star: '<path d="M32 10 L38.5 24.5 L54 26 L42 36.5 L45.5 52 L32 44 L18.5 52 L22 36.5 L10 26 L25.5 24.5Z" fill="#fff"/>',
  heart: '<path d="M32 50 Q12 36 12 24 Q12 14 22 14 Q28 14 32 21 Q36 14 42 14 Q52 14 52 24 Q52 36 32 50Z" fill="#fff"/>',
  mountain: '<path d="M8 50 L26 20 L36 34 L42 26 L56 50Z" fill="#fff" opacity=".85"/><path d="M26 20 L31 28 L27 27 L23 31Z" fill="#fff"/>',
  wave: '<path d="M8 30 Q16 22 24 30 T40 30 T56 30" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M8 42 Q16 34 24 42 T40 42 T56 42" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round" opacity=".6"/>',
  compass: '<circle cx="32" cy="32" r="19" fill="none" stroke="#fff" stroke-width="4"/><path d="M40 24 L35 35 L24 40 L29 29Z" fill="#fff"/>',
  crown: '<path d="M12 44 L14 20 L24 30 L32 16 L40 30 L50 20 L52 44Z" fill="#fff"/><rect x="12" y="46" width="40" height="5" rx="2.5" fill="#fff" opacity=".7"/>',
  rocket: '<path d="M32 8 Q44 18 42 38 H22 Q20 18 32 8Z" fill="#fff"/><circle cx="32" cy="24" r="4" fill="#000" opacity=".25"/><path d="M22 34 L14 44 L22 42Z M42 34 L50 44 L42 42Z" fill="#fff" opacity=".7"/><path d="M27 42 Q32 56 37 42Z" fill="#fff" opacity=".55"/>',
  tree: '<path d="M32 8 L48 34 H16Z" fill="#fff"/><path d="M32 20 L52 46 H12Z" fill="#fff" opacity=".7"/><rect x="29" y="46" width="6" height="10" rx="2" fill="#fff" opacity=".6"/>',
};
const tints = [
  ['#5E6BFF', '#2C2F8F'], ['#8B5CF6', '#4C1D95'], ['#34C759', '#0E6B33'], ['#FF9F0A', '#B35300'],
  ['#FF375F', '#8E0E30'], ['#0A84FF', '#063E8A'], ['#64D2FF', '#0B6E99'], ['#BF5AF2', '#5E1A8C'],
  ['#30D158', '#11663A'], ['#FFD60A', '#A67C00'], ['#8E8E93', '#3A3A3C'], ['#FF6B35', '#9A2F0A'],
  ['#5AC8FA', '#1E5F9C'], ['#AF52DE', '#5A2084'], ['#32ADE6', '#16507A'], ['#66D4A0', '#1D6B4D'],
];
function iconSvg(glyph, [a, b], i) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="t${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient><linearGradient id="s${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".25"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="64" height="64" rx="14.5" fill="url(#t${i})"/><g transform="translate(8 8) scale(.75)">${glyph}</g><rect width="64" height="64" rx="14.5" fill="url(#s${i})"/></svg>`;
}

// ---------- Default skins preview silhouette ----------
const steveHead = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><rect width="8" height="8" fill="#6E4A2E"/><rect y="2" width="8" height="6" fill="#B98868"/><rect x="1" y="4" width="2" height="1" fill="#fff"/><rect x="2" y="4" width="1" height="1" fill="#523D89"/><rect x="5" y="4" width="2" height="1" fill="#fff"/><rect x="5" y="4" width="1" height="1" fill="#523D89"/><rect x="3" y="5" width="2" height="1" fill="#94603F"/><rect x="2" y="6" width="4" height="1" fill="#6A4030"/><rect y="2" width="1" height="2" fill="#6E4A2E"/><rect x="7" y="2" width="1" height="2" fill="#6E4A2E"/></svg>`;

async function main() {
  // wallpapers
  for (const [name, def] of Object.entries(wallpapers)) {
    const svg = wallpaperSvg(name, def);
    await sharp(Buffer.from(svg)).jpeg({ quality: 88, mozjpeg: true }).toFile(path.join(A, 'wallpapers', `${name}.jpg`));
    await sharp(Buffer.from(svg)).resize(480).jpeg({ quality: 80 }).toFile(path.join(A, 'wallpapers', `${name}.thumb.jpg`));
  }
  // instance icons
  const names = Object.keys(glyphs);
  const manifest = [];
  names.forEach((g, i) => {
    const file = `${g}.svg`;
    w(path.join(A, 'icons', 'instances', file), iconSvg(glyphs[g], tints[i % tints.length], i));
    manifest.push(g);
  });
  w(path.join(A, 'icons', 'instances', 'index.json'), JSON.stringify(manifest, null, 2));
  w(path.join(A, 'ui', 'steve.svg'), steveHead);

  // app icon PNGs + ICO
  const logo = fs.readFileSync(path.join(A, 'brand', 'logo.svg'));
  const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
  const pngs = {};
  for (const s of sizes) {
    pngs[s] = await sharp(logo, { density: Math.max(72, (s / 1024) * 72 * 4) }).resize(s, s).png().toBuffer();
    fs.writeFileSync(path.join(A, 'brand', `icon-${s}.png`), pngs[s]);
  }
  fs.writeFileSync(path.join(A, 'brand', 'icon.png'), pngs[512]);
  // ICO (PNG-compressed entries)
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + 16 * icoSizes.length);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(icoSizes.length, 4);
  let offset = header.length; const bufs = [];
  icoSizes.forEach((s, i) => {
    const b = pngs[s]; const o = 6 + i * 16;
    header.writeUInt8(s >= 256 ? 0 : s, o); header.writeUInt8(s >= 256 ? 0 : s, o + 1);
    header.writeUInt8(0, o + 2); header.writeUInt8(0, o + 3);
    header.writeUInt16LE(1, o + 4); header.writeUInt16LE(32, o + 6);
    header.writeUInt32LE(b.length, o + 8); header.writeUInt32LE(offset, o + 12);
    offset += b.length; bufs.push(b);
  });
  fs.writeFileSync(path.join(A, 'brand', 'icon.ico'), Buffer.concat([header, ...bufs]));

  // preview sheet for review
  const sheetIcons = await Promise.all(names.map(g => sharp(fs.readFileSync(path.join(A, 'icons', 'instances', `${g}.svg`)), { density: 300 }).resize(128, 128).png().toBuffer()));
  const wps = await Promise.all(Object.keys(wallpapers).map(n => sharp(path.join(A, 'wallpapers', `${n}.thumb.jpg`)).resize(320, 200).toBuffer()));
  const comp = [{ input: pngs[512].length ? await sharp(pngs[512]).resize(360).toBuffer() : null, left: 40, top: 40 }];
  sheetIcons.forEach((b, i) => comp.push({ input: b, left: 440 + (i % 8) * 148, top: 40 + Math.floor(i / 8) * 148 }));
  wps.forEach((b, i) => comp.push({ input: b, left: 40 + i * 340, top: 440 }));
  await sharp({ create: { width: 2100, height: 680, channels: 4, background: '#1c1c1e' } }).composite(comp).png().toFile(path.join(A, 'preview-sheet.png'));
  console.log('assets ok');
}
main().catch(e => { console.error(e); process.exit(1); });
