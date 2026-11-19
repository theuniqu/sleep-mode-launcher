// Фоны-градиенты (тёмные, с мягким свечением и зерном): node tools/build-wallpapers.js
const fs = require('fs'), path = require('path'), sharp = require('sharp');
const OUT = path.join(__dirname, '..', 'assets', 'wallpapers'), W = 2560, H = 1600;
const T = { // база, свечения [x%, y%, радиус%, цвет, непрозрачность]
  night:  ['#070b12', [[78, 8, 60, '#1fae7a', .5], [12, 95, 55, '#0e5c63', .55], [55, 60, 40, '#0b2f3d', .6]]],
  dawn:   ['#0d0a14', [[20, 10, 58, '#d9663a', .45], [85, 90, 60, '#7a2f6e', .55], [50, 55, 35, '#3a1c4a', .5]]],
  nether: ['#0e0707', [[85, 100, 65, '#d9441a', .55], [10, 5, 50, '#6a1410', .5], [50, 60, 35, '#3a0d0c', .5]]],
  end:    ['#0a0713', [[75, 10, 60, '#7a4ad0', .5], [10, 85, 55, '#3a2380', .55], [55, 55, 40, '#1d1250', .55]]],
  deep:   ['#060a10', [[20, 90, 60, '#1c8fb0', .45], [85, 10, 55, '#0e4a6a', .55], [50, 50, 40, '#0a2a3a', .55]]],
  taiga:  ['#0a0f17', [[80, 5, 60, '#5b8fc0', .45], [10, 90, 55, '#2c5a86', .55], [50, 55, 40, '#17304a', .5]]]
};
const svg = (base, blobs) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="120"/></filter>
<filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="3"/><feColorMatrix values="0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 .07 0"/></filter>
<radialGradient id="v" cx=".5" cy=".5" r=".78"><stop offset=".5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".6"/></radialGradient></defs>
<rect width="${W}" height="${H}" fill="${base}"/>${blobs.map(([x, y, r, c, o]) => `<ellipse cx="${W * x / 100}" cy="${H * y / 100}" rx="${W * r / 100}" ry="${H * r / 100 * .8}" fill="${c}" opacity="${o}" filter="url(#b)"/>`).join('')}
<rect width="${W}" height="${H}" filter="url(#n)"/><rect width="${W}" height="${H}" fill="url(#v)"/></svg>`;
(async () => {
  for (const [n, [b, bl]] of Object.entries(T)) {
    const buf = Buffer.from(svg(b, bl));
    await sharp(buf).jpeg({ quality: 88, mozjpeg: true }).toFile(path.join(OUT, n + '.jpg'));
    await sharp(buf).resize(480).jpeg({ quality: 82 }).toFile(path.join(OUT, n + '.thumb.jpg')); console.log('ok', n);
  }
})();
