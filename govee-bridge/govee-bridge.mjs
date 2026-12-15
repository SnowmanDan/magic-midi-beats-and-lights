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

  In the Govee Home app, turn on Device Settings > LAN Control for each light first.
*/
import dgram from 'node:dgram';
import http from 'node:http';

const HTTP_PORT = Number(process.env.PORT || 4719);
const FPS = Number(process.env.FPS || 20);          // light updates per second sent to the device
const DECAY = Number(process.env.DECAY || 0.80);    // how fast a flash fades each frame (lower = faster)
const FLOOR = Number(process.env.FLOOR || 0.06);    // dim glow left between hits (0 = go dark)
const SCAN_ADDR = '239.255.255.250', SCAN_PORT = 4001, REPLY_PORT = 4002, CMD_PORT = 4003;

const devices = new Map();                           // ip -> { ip, sku, device }
const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });

function send(ip, cmd, data) {
  const buf = Buffer.from(JSON.stringify({ msg: { cmd, data } }));
  sock.send(buf, CMD_PORT, ip);
}
function addDevice(info) {
  if (devices.has(info.ip)) return;
  devices.set(info.ip, info);
  console.log(`🎄 Found ${info.sku || 'Govee light'} at ${info.ip}`);
  send(info.ip, 'turn', { value: 1 });
  send(info.ip, 'brightness', { value: 100 });
}

sock.on('message', (buf, rinfo) => {
  try {
    const { msg } = JSON.parse(buf.toString());
    if (msg?.cmd === 'scan') addDevice({ ip: msg.data.ip || rinfo.address, sku: msg.data.sku, device: msg.data.device });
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

/* ---------- Flash and fade ----------
   Each pad hit sets a color at full strength. A steady loop then fades it,
   sending at most FPS updates a second so the light is never flooded. */
let color = [255, 255, 255], level = 0, lastSent = '';
function frame() {
  level = Math.max(FLOOR, level * DECAY);
  const rgb = color.map(c => Math.round(c * level));
  const key = rgb.join(',');
  if (key === lastSent) return;
  lastSent = key;
  for (const ip of devices.keys()) send(ip, 'colorwc', { color: { r: rgb[0], g: rgb[1], b: rgb[2] }, colorTemInKelvin: 0 });
}
setInterval(frame, 1000 / FPS);

function hit(hex, vel) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return false;
  color = [0, 2, 4].map(i => parseInt(m[1].substr(i, 2), 16));
  if (process.env.DEBUG) console.log(`hit ${hex} ${vel}`);
  level = Math.max(level, Math.min(1, 0.35 + 0.65 * vel)); // soft hits still show
  frame();                                                  // send right away, don't wait for the next tick
  return true;
}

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
    res.end(JSON.stringify({ ok: true, devices: [...devices.values()] }));
  } else if (url.pathname === '/hit' && req.method === 'POST') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 200) req.destroy(); });
    req.on('end', () => {
      const [hex, vel] = body.split(',');                 // body is "#ff3355,0.8"
      res.writeHead(hit(hex, Number(vel) || 1) ? 204 : 400).end();
    });
  } else {
    res.writeHead(404).end();
  }
});
server.listen(HTTP_PORT, '127.0.0.1', () => {
  console.log(`Govee bridge running. In Magic Midi Beats & Lights, turn on "🎄 Tree lights". (Ctrl+C to stop)`);
});
