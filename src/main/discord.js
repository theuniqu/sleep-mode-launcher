// Discord Rich Presence без сторонних библиотек: общение с клиентом Discord через именованный канал discord-ipc-N.
const net = require('net');
const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const pack = (op, obj) => { const d = Buffer.from(JSON.stringify(obj)); const b = Buffer.alloc(8 + d.length); b.writeInt32LE(op, 0); b.writeInt32LE(d.length, 4); d.copy(b, 8); return b; };

const BS = String.fromCharCode(92), PIPE = process.env.SML_DISCORD_PIPE || (BS + BS + '.' + BS + 'pipe' + BS + 'discord-ipc-'); // \.\pipe\discord-ipc-
let sock = null, clientId = null, ready = false, buf = Buffer.alloc(0), retry = null, activity = null, nonce = 0, wanted = false;

function connect(i = 0) {
  if (!wanted || sock) return;
  if (i > 9) { retry = setTimeout(() => { retry = null; connect(0); }, 20000); return; } // Discord не запущен — попробуем позже
  const s = net.createConnection(PIPE + i);
  let opened = false;
  s.on('connect', () => { opened = true; sock = s; buf = Buffer.alloc(0); s.write(pack(OP.HANDSHAKE, { v: 1, client_id: clientId })); });
  s.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 8) {
      const op = buf.readInt32LE(0), len = buf.readInt32LE(4); if (buf.length < 8 + len) break;
      let msg = null; try { msg = JSON.parse(buf.slice(8, 8 + len).toString('utf8')); } catch {}
      buf = buf.slice(8 + len);
      if (op === OP.PING) s.write(pack(OP.PONG, msg || {}));
      else if (op === OP.CLOSE) { try { s.destroy(); } catch {} }
      else if (msg && msg.evt === 'READY') { ready = true; push(); }
    }
  });
  s.on('error', () => { if (!opened) connect(i + 1); });
  s.on('close', () => { if (sock === s) { sock = null; ready = false; if (wanted) retry = setTimeout(() => { retry = null; connect(0); }, 15000); } });
}
function push() {
  if (!sock || !ready) return;
  sock.write(pack(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: activity || null }, nonce: String(++nonce) }));
}
function start(id) {
  id = String(id || '').trim(); if (!/^\d{17,20}$/.test(id)) return stop();
  if (wanted && clientId === id) return;
  stop(); clientId = id; wanted = true; connect(0);
}
function stop() { wanted = false; ready = false; clearTimeout(retry); retry = null; if (sock) { try { sock.destroy(); } catch {} sock = null; } }
function setActivity(a) { activity = a; push(); }

module.exports = { start, stop, setActivity };
