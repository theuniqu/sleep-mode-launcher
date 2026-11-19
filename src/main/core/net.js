// Сетевой слой: JSON, скачивание с проверкой хэша, повторы, отмена, прогресс.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');

const UA = 'SleepModeLauncher/1.0';
const isAbort = (e, signal) => (signal && signal.aborted) || (e && (e.name === 'AbortError' || e.code === 'ABORT_ERR'));

async function fetchJson(url, { signal, retries = 3 } = {}) {
  let last;
  for (let a = 0; a < retries; a++) {
    try {
      const r = await fetch(url, { signal, headers: { 'User-Agent': UA } });
      if (!r.ok) { const e = new Error(`HTTP ${r.status}: ${url}`); e.status = r.status; throw e; }
      return await r.json();
    } catch (e) {
      if (isAbort(e, signal)) throw e;
      last = e;
      if (e.status && e.status < 500 && e.status !== 429) break; // 4xx повторять бессмысленно
      await new Promise(r => setTimeout(r, 400 * (a + 1)));
    }
  }
  throw last;
}

function hashFile(file, algo = 'sha1') {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(algo);
    fs.createReadStream(file).on('data', c => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

async function downloadFile(url, dest, o = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const algo = o.sha256 ? 'sha256' : o.sha1 ? 'sha1' : null;
  const want = (o.sha256 || o.sha1 || '').toLowerCase();
  let last;
  for (let a = 0; a < (o.retries || 3); a++) {
    if (o.signal && o.signal.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' });
    const part = `${dest}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.part`; // уникальное имя: параллельные загрузки не портят друг друга
    let got = 0;
    try {
      const r = await fetch(url, { signal: o.signal, headers: { 'User-Agent': UA } });
      if (!r.ok) { const e = new Error(`HTTP ${r.status}: ${url}`); e.status = r.status; throw e; }
      const h = algo ? crypto.createHash(algo) : null;
      // Пишем вручную, по одному куску за раз (копия данных, без потоковых труб): так исключаем порчу буферов при записи.
      const fh = await fs.promises.open(part, 'w');
      try {
        let pend = [], pendLen = 0;
        const flush = async () => { if (!pendLen) return; const buf = Buffer.concat(pend, pendLen); pend = []; pendLen = 0; let off = 0; while (off < buf.length) { const { bytesWritten } = await fh.write(buf, off, buf.length - off); off += bytesWritten; } };
        for await (const chunk of r.body) {
          if (o.signal && o.signal.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' });
          const c = Buffer.from(chunk); got += c.length; if (h) h.update(c); if (o.onBytes) o.onBytes(c.length);
          pend.push(c); pendLen += c.length; if (pendLen >= 1 << 20) await flush();
        }
        await flush(); await fh.sync();
      } finally { await fh.close(); }
      if (h && h.digest('hex') !== want) throw new Error('Контрольная сумма не совпала: ' + path.basename(dest));
      if (algo && o.verifyDisk && (await hashFile(part, algo)) !== want) throw new Error('Файл записан на диск с ошибкой (проверьте антивирус и состояние диска): ' + path.basename(dest));
      fs.renameSync(part, dest);
      return;
    } catch (e) {
      try { fs.unlinkSync(part); } catch {}
      if (o.onBytes && got) o.onBytes(-got);
      if (isAbort(e, o.signal)) throw e;
      last = e;
      if (e.status && e.status < 500 && e.status !== 429) break;
      await new Promise(r => setTimeout(r, 500 * (a + 1)));
    }
  }
  throw last;
}

// Файл годится, если существует и (при известном размере) совпадает по размеру; полный хэш — при verify.
async function fileValid(file, { sha1, sha256, size }, verify) {
  let st;
  try { st = fs.statSync(file); } catch { return false; }
  if (size && st.size !== size) return false;
  if (verify) {
    if (sha256) return (await hashFile(file, 'sha256')) === sha256.toLowerCase();
    if (sha1) return (await hashFile(file, 'sha1')) === sha1.toLowerCase();
  }
  return st.size > 0 || size === 0;
}

// Трекер прогресса: этапы с весами, скорость, количество файлов, остаток.
class Tracker {
  constructor(emit) { this.emit = emit || (() => {}); this.done = 0; this.cur = null; this.t0 = Date.now(); this.samples = []; this.last = 0; }
  begin(key, label, weight) { this.done += this.cur ? this.cur.weight : 0; this.cur = { key, label, weight, files: 0, filesDone: 0, bytes: 0, bytesDone: 0 }; this.samples = []; this.push(true); }
  addWork(files, bytes) { this.cur.files += files; this.cur.bytes += bytes; }
  bytes(n) { this.cur.bytesDone += n; const now = Date.now(); this.samples.push([now, n]); while (this.samples.length && now - this.samples[0][0] > 3000) this.samples.shift(); this.push(); }
  file() { this.cur.filesDone++; this.push(); }
  finish() { this.done += this.cur ? this.cur.weight : 0; this.cur = null; this.emit({ percent: 100, stage: 'Готово', speed: 0, filesDone: 0, files: 0, bytesLeft: 0 }); }
  push(force) {
    const now = Date.now(); if (!force && now - this.last < 150) return; this.last = now;
    const c = this.cur; if (!c) return;
    const frac = c.bytes ? Math.max(0, Math.min(1, c.bytesDone / c.bytes)) : c.files ? c.filesDone / c.files : 0;
    const speed = this.samples.reduce((s, x) => s + x[1], 0) / 3;
    this.emit({ percent: Math.min(99, Math.round((this.done + frac * c.weight) * 100)), stage: c.label, speed, files: c.files, filesDone: c.filesDone, bytesLeft: Math.max(0, c.bytes - c.bytesDone) });
  }
}

async function runPool(items, limit, worker, signal) {
  let i = 0, err = null;
  const run = async () => {
    while (!err && i < items.length) {
      if (signal && signal.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' });
      const it = items[i++];
      try { await worker(it); } catch (e) { err = err || e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  if (err) throw err;
}

// items: [{url, dest, sha1?, sha256?, size?}]
async function ensureFiles(items, tracker, { signal, verify = false, concurrency = 8 } = {}) {
  const todo = [];
  for (const it of items) {
    if (await fileValid(it.dest, it, verify)) continue;
    todo.push(it);
  }
  tracker.addWork(todo.length, todo.reduce((s, x) => s + (x.size || 0), 0));
  await runPool(todo, concurrency, async it => {
    await downloadFile(it.url, it.dest, { sha1: it.sha1, sha256: it.sha256, signal, onBytes: n => tracker.bytes(n) });
    tracker.file();
  }, signal);
  return todo.length;
}

module.exports = { fetchJson, downloadFile, hashFile, fileValid, Tracker, ensureFiles, runPool, isAbort, UA };
