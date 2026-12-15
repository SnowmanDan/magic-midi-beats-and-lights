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
    MODE=segments   (default) animate the light segment by segment, bottom to top
    MODE=stream     Govee's fast "razer" streaming mode (on an H6871 it only reaches part of the string)
    MODE=hybrid     experiment: fast streaming on the part it reaches, segment commands for the rest
    MODE=simple     whole light flashes one color (for lights that don't support segments)
    SEGMENTS=15     how many sections to draw; the light blends smoothly between them
    FPS=15          updates per second sent to the light
    DEBUG=1         print each pad hit

  In the Govee Home app, turn on Device Settings > LAN Control for each light first.
*/
import dgram from 'node:dgram';
import http from 'node:http';

const HTTP_PORT = Number(process.env.PORT || 4719);
const MODE = ['simple', 'stream', 'hybrid'].includes(process.env.MODE) ? process.env.MODE : 'segments';
const N = Math.max(2, Math.min(200, Number(process.env.SEGMENTS || 15)));   // must match the segment count in the Govee app (15 on an H6871)
const FPS = Number(process.env.FPS || 15);
const STRETCH = process.env.STRETCH === '1' ? 1 : 0;      // 1 = ask the light to blend our sections across all its LEDs (not every model honors it)
const RGBW = process.env.RGBW === '1';                // some lights (RGBWIC, like the H6871) may take 4 bytes per section: R G B W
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
/* Segment colors, the same command the Govee app sends when you color segments:
   a 20-byte packet 33 05 15 01 R G B, five zeros, a bit mask of which segments
   to color, zero padding, XOR checksum. One message can carry several packets. */
function blePacket(bytes) {
  const b = [...bytes]; while (b.length < 19) b.push(0);
  b.push(b.reduce((a, c) => a ^ c, 0));
  return Buffer.from(b).toString('base64');
}
let lastSegKey = '';
let idleTick = 0;
function sendSegments(px, from = 0) {
  /* Each packet takes the light a moment to apply, so a frame must use as few
     packets as possible. While playing, every segment is drawn in the latest
     pad's color at one of three levels (off, dim, full): at most 3 packets.
     The idle rainbow uses more colors, so it only updates a few times a second. */
  const playing = effects.length > 0, latest = playing && effects[effects.length - 1].rgb;
  if (!playing && idleTick++ % 4) return;
  const groups = new Map();                            // same color -> one packet for all those segments
  px.forEach(([r, g, b], i) => {
    if (i < from) return;
    let q;
    if (playing) {
      const v = Math.max(r, g, b) / 255, level = v > 0.5 ? 1 : v > 0.15 ? 0.35 : 0;
      q = latest.map(c => Math.round(c * level));
    } else q = [r, g, b].map(v => Math.min(255, Math.round(v / 48) * 48));
    const key = q.join(',');
    if (!groups.has(key)) groups.set(key, { q, mask: 0 });
    groups.get(key).mask |= 1 << i;
  });
  const allKey = [...groups.keys()].join('|') + [...groups.values()].map(g => g.mask).join(',');
  if (allKey === lastSegKey) return;                   // nothing changed, don't send
  lastSegKey = allKey;
  const command = [...groups.values()].map(({ q, mask }) =>
    blePacket([0x33, 0x05, 0x15, 0x01, ...q, 0, 0, 0, 0, 0, mask & 255, (mask >> 8) & 255, (mask >> 16) & 255]));
  sendAll('ptReal', { command });
}
const HYBRID_SPLIT = Number(process.env.SPLIT || 7);   // hybrid: the first segments of the string are streamed fast, the rest use segment commands
let lastWash = '';
// Our picture runs bottom (0) to top. Segment numbers follow the string, which starts at the top of the tree.
const TOP_FIRST = process.env.TOP_FIRST !== '0';
function sendFrame(pic) {
  const px = TOP_FIRST ? [...pic].reverse() : pic;      // now in string order
  if (MODE === 'segments') return sendSegments(px);
  if (MODE === 'hybrid') {
    // streaming only reaches the start of the string: stretch those first segments over all 15 streamed sections
    const head = Array.from({ length: N }, (_, i) => px[Math.min(HYBRID_SPLIT - 1, Math.floor(i * HYBRID_SPLIT / N))]);
    const bytes = [0xB0, 0, N];
    for (const [r, g, b] of head) bytes.push(clamp255(r), clamp255(g), clamp255(b));
    sendAll('razer', razerPacket(bytes));
    // the slower part gets one broad wash (a single packet, so the light applies it quickly): the brightest color there
    let wash = [0, 0, 0];
    for (let i = HYBRID_SPLIT; i < N; i++) if (Math.max(...px[i]) > Math.max(...wash)) wash = px[i];
    const q = wash.map(v => Math.min(255, Math.round(v / 32) * 32)), key = q.join(',');
    if (key !== lastWash) {
      lastWash = key;
      let mask = 0; for (let i = HYBRID_SPLIT; i < N; i++) mask |= 1 << i;
      sendAll('ptReal', { command: [blePacket([0x33, 0x05, 0x15, 0x01, ...q, 0, 0, 0, 0, 0, mask & 255, (mask >> 8) & 255, (mask >> 16) & 255])] });
    }
    return;
  }
  // B0, gradient on (the light blends between our sections), section count, then R G B per section
  const bytes = [0xB0, STRETCH, px.length];
  for (const [r, g, b] of px) { bytes.push(clamp255(r), clamp255(g), clamp255(b)); if (RGBW) bytes.push(0); }
  sendAll('razer', razerPacket(bytes));
}
const clamp255 = v => Math.max(0, Math.min(255, Math.round(v)));

function addDevice(info) {
  if (devices.has(info.ip)) return;
  devices.set(info.ip, info);
  console.log(`🎄 Found ${info.sku || 'Govee light'} at ${info.ip} (mode: ${MODE})`);
  send(info.ip, 'turn', { value: 1 });
  send(info.ip, 'brightness', { value: 100 });
  if (MODE === 'stream' || MODE === 'hybrid') send(info.ip, 'razer', razerPacket([0xB1, 0x01]));
  else send(info.ip, 'razer', razerPacket([0xB1, 0x00]));   // make sure an old streaming session isn't still holding the light
  if (MODE !== 'simple') hello = 0;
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

// Every effect travels the full height of the tree, so each press reaches the top.
const PATTERNS = {
  ripple:  (e, t, pos) => band(Math.abs(pos - e.h), t * 2.4, 0.2) * (1 - 0.6 * t / LIFE.ripple),     // rings race to the top and bottom
  row:     (e, t, pos) => band(pos, e.h, 0.15 + t * 2.5) * (1 - t / LIFE.row),                        // a stripe that grows to fill the tree
  column:  (e, t, pos) => band(pos, t * 2.2 - 0.1, 0.25),                                              // shoots up from the bottom to the tip
  xbeams:  (e, t, pos) => band(pos, 1.1 - t * 2.2, 0.25),                                              // falls from the tip to the bottom
  cross:   (e, t, pos) => Math.max(0.7 * (1 - t / 0.4), band(pos, e.h, 0.2)) * (1 - t / LIFE.cross),  // whole-tree pop
  diamond: (e, t, pos) => Math.max(band(pos, e.h + t * 2, 0.2), band(pos, e.h - t * 2, 0.2)) * (1 - 0.5 * t / LIFE.diamond),
  burst:   (e, t, pos) => (1 - t / LIFE.burst) ** 1.5,                                                 // the whole tree flashes
  sparkle: () => 0,                                                                                    // drawn separately below
};
const LIFE = { ripple: .9, row: .6, column: .6, xbeams: .6, cross: .6, diamond: .9, burst: .6, sparkle: .8 };
const WASH = 0.3;                                      // every hit also tints the whole tree briefly

function hit({ color, vel = 1, row = 3, col = 0, pattern }) {
  const rgb = hexRgb(color);
  if (!rgb) return false;
  if (!PATTERNS[pattern]) pattern = Object.keys(PATTERNS)[col % 8];
  if (process.env.DEBUG) console.log(`hit ${color} vel ${vel} row ${row} ${pattern}`);
  lastHit = now();
  effects.push({ rgb, vel: 0.4 + 0.6 * Math.min(1, vel), h: Math.min(1, Math.max(0, row / 7)), pattern, t0: lastHit });
  if (effects.length > 24) effects.shift();
  if (MODE === 'simple') { simpleColor = rgb; simpleLevel = Math.max(simpleLevel, 0.35 + 0.65 * vel); }
  if (MODE === 'simple') frame();                      // segments mode waits for the next tick: bursts of extra packets can freeze the light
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
  if (process.env.CALIBRATE) {                         // color blocks of 25 sections, to count how many the light has
    const BLOCKS = [[255,0,0],[255,120,0],[255,230,0],[0,255,0],[0,230,255],[0,0,255],[160,0,255],[255,0,160],[255,255,255],[80,80,80]];
    const n = Number(process.env.CALIBRATE) > 1 ? Number(process.env.CALIBRATE) : 10, grad = process.env.GRADIENT === '0' ? 0 : 1;
    const bytes = [0xB0, grad, n];
    for (let i = 0; i < n; i++) bytes.push(...BLOCKS[Math.floor(i * 10 / n)], ...(RGBW ? [0] : []));
    sendAll('razer', razerPacket(bytes));
    return;
  }
  if (MODE === 'simple') {
    simpleLevel = Math.max(0.06, simpleLevel * 0.8);
    const rgb = simpleColor.map(c => clamp255(c * simpleLevel)), key = rgb.join(',');
    if (key !== lastSimple) { lastSimple = key; sendAll('colorwc', { color: { r: rgb[0], g: rgb[1], b: rgb[2] }, colorTemInKelvin: 0 }); }
    return;
  }
  const t = now();
  for (const p of px) for (let c = 0; c < 3; c++) p[c] *= 0.8;     // trails: old light fades a bit each frame
  if (hello >= 0 && hello < 1) {                                     // startup sweep, so you can see it's connected
    hello += 1 / (FPS * 1.5);
    for (let i = 0; i < N; i++) paint(i, hsv(i / N), band(i / (N - 1), hello * 1.2, 0.2));
  }
  idleGlow(t);
  effects = effects.filter(e => t - e.t0 < LIFE[e.pattern]);
  for (const e of effects) {
    const age = t - e.t0;
    if (e.pattern === 'sparkle') {
      for (let s = 0; s < Math.ceil(N / 3); s++) paint(Math.floor(Math.random() * N), Math.random() < 0.25 ? [255, 255, 255] : e.rgb, e.vel * (1 - age / LIFE.sparkle));
      continue;
    }
    const wash = age < 0.35 ? WASH * (1 - age / 0.35) : 0;
    for (let i = 0; i < N; i++) paint(i, e.rgb, e.vel * Math.max(wash, PATTERNS[e.pattern](e, age, i / (N - 1))));
  }
  sendFrame(px);
}
setInterval(frame, 1000 / FPS);
if (MODE === 'stream' || MODE === 'hybrid') setInterval(streamOn, 20000);   // streaming switches itself off if it goes quiet; keep it on

function shutdown() {                                    // hand the light back to its normal scene
  if (MODE === 'stream' || MODE === 'hybrid') streamOff();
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
