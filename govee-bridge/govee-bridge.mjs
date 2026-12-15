#!/usr/bin/env node
/*
  Govee bridge for Magic Midi Beats & Lights.

  A web page can't send UDP, which is what Govee's local "LAN Control" uses,
  so this tiny helper sits in between:

     web page  --HTTP on 127.0.0.1-->  this bridge  --UDP on your Wi-Fi-->  Govee lights

  No dependencies and no API key. Needs Node 18 or newer.

  Usage:
    node govee-bridge.mjs                 find Govee lights on the network automatically
    node govee-bridge.mjs 192.168.1.50    talk to one light at a known IP (skips discovery)

  Settings (environment variables):
    MODE=segments   (default) animate the light section by section, bottom to top
    MODE=simple     whole light flashes one color (for lights that don't support segments)
    SEGMENTS=30     how many sections to draw; the light blends smoothly between them
    FPS=25          updates per second sent to the light
    DEBUG=1         print each pad hit

  In the Govee Home app, turn on Device Settings > LAN Control for each light first.
*/
import dgram from 'node:dgram';
import http from 'node:http';

const HTTP_PORT = Number(process.env.PORT || 4719);
const MODE = process.env.MODE === 'simple' ? 'simple' : 'segments';
const N = Math.max(2, Math.min(80, Number(process.env.SEGMENTS || 30)));
const FPS = Number(process.env.FPS || 25);
const IDLE_SEC = 15;                                 // matches the app's screensaver delay
const SCAN_ADDR = '239.255.255.250', SCAN_PORT = 4001, REPLY_PORT = 4002, CMD_PORT = 4003;

const devices = new Map();                           // ip -> { ip, sku }
const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });

function send(ip, cmd, data) { sock.send(Buffer.from(JSON.stringify({ msg: { cmd, data } })), CMD_PORT, ip); }
function sendAll(cmd, data) { for (const ip of devices.keys()) send(ip, cmd, data); }

/* Govee's "razer" streaming mode (the same one Razer Chroma uses) takes a
   small binary packet, base64-encoded inside the usual JSON message:
     BB, length (2 bytes), command, payload..., XOR checksum
   B1 01 turns streaming on, B1 00 turns it off, B0 sends colors. */
function razerPacket(bytes) {
  const pkt = [0xBB, 0x00, bytes.length - 1, ...bytes];
  if (bytes.length - 1 > 255) { pkt[1] = (bytes.length - 1) >> 8; pkt[2] = (bytes.length - 1) & 255; }
  pkt.push(pkt.reduce((a, b) => a ^ b, 0));
  return { pt: Buffer.from(pkt).toString('base64') };
}
const streamOn = () => sendAll('razer', razerPacket([0xB1, 0x01]));
const streamOff = () => sendAll('razer', razerPacket([0xB1, 0x00]));
function sendFrame(px) {
  // B0, gradient on (the light blends between our sections), section count, then R G B per section
  const bytes = [0xB0, 0x01, px.length];
  for (const [r, g, b] of px) bytes.push(clamp255(r), clamp255(g), clamp255(b));
  sendAll('razer', razerPacket(bytes));
}
const clamp255 = v => Math.max(0, Math.min(255, Math.round(v)));

function addDevice(info) {
  if (devices.has(info.ip)) return;
  devices.set(info.ip, info);
  console.log(`🎄 Found ${info.sku || 'Govee light'} at ${info.ip} (mode: ${MODE})`);
  send(info.ip, 'turn', { value: 1 });
  send(info.ip, 'brightness', { value: 100 });
  if (MODE === 'segments') { send(info.ip, 'razer', razerPacket([0xB1, 0x01])); hello = 0; }
}

sock.on('message', (buf, rinfo) => {
  try {
    const { msg } = JSON.parse(buf.toString());
    if (msg?.cmd === 'scan') addDevice({ ip: msg.data.ip || rinfo.address, sku: msg.data.sku });
  } catch { /* ignore anything that isn't Govee JSON */ }
});
sock.on('error', err => {
  console.error(`UDP error: ${err.message}`);
  if (err.code === 'EADDRINUSE') console.error(`Port ${REPLY_PORT} is busy. Is another Govee tool (Home Assistant, Homebridge, another bridge) running on this computer?`);
  process.exit(1);
});

const fixedIp = process.argv[2];
sock.bind(REPLY_PORT, () => {
  if (fixedIp) { addDevice({ ip: fixedIp, sku: 'Govee light' }); return; }
  try { sock.addMembership(SCAN_ADDR); } catch { /* not required for receiving replies */ }
  const scan = () => sock.send(Buffer.from(JSON.stringify({ msg: { cmd: 'scan', data: { account_topic: 'reserve' } } })), SCAN_PORT, SCAN_ADDR);
  scan(); setInterval(scan, 10000);                  // keep looking, in case a light is plugged in later
  setTimeout(() => {
    if (!devices.size) console.log('Still looking... Check that LAN Control is on in the Govee Home app, and that this computer is on the same Wi-Fi as the lights.');
  }, 4000);
});

/* ---------- Effects ----------
   The light is drawn as N sections from the bottom (0) to the top (1).
   Each pad hit starts an effect at the height of its row, using the pattern
   of its column, so the tree echoes what the pads and screen are doing. */
const hexRgb = hex => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); return m && [0, 2, 4].map(i => parseInt(m[1].substr(i, 2), 16)); };
let px = Array.from({ length: N }, () => [0, 0, 0]);
let effects = [], lastHit = 0, hello = -1;
const now = () => performance.now() / 1000;

function paint(i, rgb, k) {                            // brighten section i toward rgb by k (0..1), never darken
  if (i < 0 || i >= N || k <= 0) return;
  const p = px[i]; for (let c = 0; c < 3; c++) p[c] = Math.max(p[c], rgb[c] * Math.min(1, k));
}
const band = (pos, center, width) => Math.max(0, 1 - Math.abs(pos - center) / width);   // soft-edged stripe

const PATTERNS = {
  ripple:  (e, t, pos) => band(Math.abs(pos - e.h), t * 1.6, 0.08) * (1 - t / 0.8),          // rings spread up and down
  row:     (e, t, pos) => band(pos, e.h, 0.12) * (1 - t / 0.5),                                // a stripe at the row's height
  column:  (e, t, pos) => band(pos, t * 2.2, 0.12) * (pos <= t * 2.2 ? 1 : 0.2),              // shoots up from the bottom
  xbeams:  (e, t, pos) => band(pos, 1 - t * 2.2, 0.12),                                       // falls from the top
  cross:   (e, t, pos) => Math.max(0.45 * (1 - t / 0.35), band(pos, e.h, 0.1)) * (1 - t / 0.6),// whole-tree pop plus a stripe
  diamond: (e, t, pos) => Math.max(band(pos, e.h + t * 1.3, 0.07), band(pos, e.h - t * 1.3, 0.07)) * (1 - t / 0.8),
  burst:   (e, t, pos) => (1 - t / 0.5) ** 2,                                                  // the whole tree flashes
  sparkle: () => 0,                                                                            // drawn separately below
};
const LIFE = { ripple: .8, row: .5, column: .6, xbeams: .6, cross: .6, diamond: .8, burst: .5, sparkle: .7 };

function hit({ color, vel = 1, row = 3, col = 0, pattern }) {
  const rgb = hexRgb(color);
  if (!rgb) return false;
  if (!PATTERNS[pattern]) pattern = Object.keys(PATTERNS)[col % 8];
  if (process.env.DEBUG) console.log(`hit ${color} vel ${vel} row ${row} ${pattern}`);
  lastHit = now();
  effects.push({ rgb, vel: 0.4 + 0.6 * Math.min(1, vel), h: Math.min(1, Math.max(0, row / 7)), pattern, t0: lastHit });
  if (effects.length > 24) effects.shift();
  if (MODE === 'simple') { simpleColor = rgb; simpleLevel = Math.max(simpleLevel, 0.35 + 0.65 * vel); }
  frame();                                             // show it right away, don't wait for the next tick
  return true;
}

function idleGlow(t) {                                 // slow rainbow that climbs the tree while nobody plays
  const quiet = now() - lastHit;
  if (lastHit && quiet < IDLE_SEC) return;
  const k = Math.min(1, (quiet - IDLE_SEC) / 3) * 0.35;  // fades in over 3 seconds
  for (let i = 0; i < N; i++) {
    const hue = (i / N - t * 0.08) % 1;
    paint(i, hsv(hue < 0 ? hue + 1 : hue), k * (0.6 + 0.4 * Math.sin(t * 2 + i * 0.7)));
  }
}
function hsv(h) {
  const f = n => { const k = (n + h * 6) % 6; return 255 * (1 - Math.max(0, Math.min(k, 4 - k, 1))); };
  return [f(5), f(3), f(1)];
}

let simpleColor = [255, 255, 255], simpleLevel = 0, lastSimple = '';
function frame() {
  if (!devices.size) return;
  if (MODE === 'simple') {
    simpleLevel = Math.max(0.06, simpleLevel * 0.8);
    const rgb = simpleColor.map(c => clamp255(c * simpleLevel)), key = rgb.join(',');
    if (key !== lastSimple) { lastSimple = key; sendAll('colorwc', { color: { r: rgb[0], g: rgb[1], b: rgb[2] }, colorTemInKelvin: 0 }); }
    return;
  }
  const t = now();
  for (const p of px) for (let c = 0; c < 3; c++) p[c] *= 0.72;     // trails: old light fades a bit each frame
  if (hello >= 0 && hello < 1) {                                     // startup sweep, so you can see it's connected
    hello += 1 / (FPS * 1.5);
    for (let i = 0; i < N; i++) paint(i, hsv(i / N), band(i / (N - 1), hello * 1.2, 0.2));
  }
  idleGlow(t);
  effects = effects.filter(e => t - e.t0 < LIFE[e.pattern]);
  for (const e of effects) {
    const age = t - e.t0;
    if (e.pattern === 'sparkle') {
      for (let s = 0; s < Math.ceil(N / 8); s++) paint(Math.floor(Math.random() * N), Math.random() < 0.25 ? [255, 255, 255] : e.rgb, e.vel * (1 - age / LIFE.sparkle));
      continue;
    }
    for (let i = 0; i < N; i++) paint(i, e.rgb, e.vel * PATTERNS[e.pattern](e, age, i / (N - 1)));
  }
  sendFrame(px);
}
setInterval(frame, 1000 / FPS);
if (MODE === 'segments') setInterval(streamOn, 20000);   // streaming switches itself off if it goes quiet; keep it on

function shutdown() {                                    // hand the light back to its normal scene
  if (MODE === 'segments') streamOff();
  setTimeout(() => process.exit(0), 150);
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);

/* ---------- Local web server the page talks to ----------
   Only listens on 127.0.0.1, so nothing else on the network can reach it. */
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, mode: MODE, devices: [...devices.values()] }));
  } else if (url.pathname === '/hit' && req.method === 'POST') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 300) req.destroy(); });
    req.on('end', () => {
      const [color, vel, row, col, pattern] = body.split(',');  // "#ff3355,0.8,3,2,sparkle"
      res.writeHead(hit({ color, vel: Number(vel) || 1, row: Number(row) || 0, col: Number(col) || 0, pattern }) ? 204 : 400).end();
    });
  } else {
    res.writeHead(404).end();
  }
});
server.listen(HTTP_PORT, '127.0.0.1', () => {
  console.log(`Govee bridge running (${MODE} mode). In Magic Midi Beats & Lights, turn on "🎄 Tree lights". (Ctrl+C to stop)`);
});
