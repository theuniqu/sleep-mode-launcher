// Рендер вокселных пейзажей: electron tools/render/shoot.js <biome> [out.png]
const { app, BrowserWindow } = require('electron');
const path = require('path'), fs = require('fs');
app.commandLine.appendSwitch('ignore-gpu-blocklist'); app.commandLine.appendSwitch('enable-webgl'); app.commandLine.appendSwitch('use-angle', 'd3d11');
const [biome = 'dawn', out = path.join(__dirname, biome + '.png')] = process.argv.slice(2).filter(a => !a.startsWith('--') && !a.endsWith('shoot.js') && a !== '.');
app.whenReady().then(async () => {
  const W = 2560, H = 1600;
  const win = new BrowserWindow({ width: W, height: H, show: false, useContentSize: true, webPreferences: { offscreen: false, backgroundThrottling: false } });
  win.webContents.on('console-message', (e, l, m) => console.log('[page]', m));
  await win.loadFile(path.join(__dirname, 'scene.html'), { query: { b: biome, w: W, h: H, hide: process.env.HIDE || '' } });
  for (let i = 0; i < 120 && !(await win.webContents.executeJavaScript('window.__done===true')); i++) await new Promise(r => setTimeout(r, 500));
  const data = await win.webContents.executeJavaScript('document.querySelector("canvas").toDataURL("image/png")');
  fs.writeFileSync(out, Buffer.from(data.split(',')[1], 'base64')); console.log('saved', out); app.quit();
});
