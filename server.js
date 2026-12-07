/* 双影棋 · 联机服务
   一个文件搞定：静态页面 + WebSocket 房间
   运行：node server.js   （默认 8099 端口，可用 PORT=xxxx 覆盖） */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8099;
const HTML = path.join(__dirname, 'index.html');

const server = http.createServer((req, res) => {
  const u = decodeURIComponent((req.url || '/').split('?')[0]);
  if (u === '/' || u === '/index.html' || u === '/双影棋.html') {
    fs.readFile(HTML, (err, data) => {
      if (err) { res.writeHead(500); res.end('index.html missing'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(data);
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('404');
});

const wss = new WebSocketServer({ server, path: '/ws' });
const rooms = new Map();
const TURN_MS = 120000;

function makeCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do { c = ''; for (let i = 0; i < 4; i++) c += abc[Math.floor(Math.random() * abc.length)]; }
  while (rooms.has(c));
  return c;
}
function send(ws, obj) { try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch (e) {} }

function armTimer(room) {
  clearTimeout(room.timer);
  if (!room.players.red || !room.players.blue) return;
  room.timer = setTimeout(() => {
    if (!room.players.red || !room.players.blue) return;
    for (const c of ['red', 'blue']) if (!room.ready[c]) { room.moves[c] = null; room.ready[c] = true; }
    broadcastTurns(room);
  }, TURN_MS);
}

function broadcastTurns(room) {
  const msg = { t: 'turns', round: room.round, red: room.moves.red, blue: room.moves.blue };
  send(room.players.red, msg);
  send(room.players.blue, msg);
  room.moves = { red: undefined, blue: undefined };
  room.ready = { red: false, blue: false };
  room.round++;
  armTimer(room);
}

function leave(ws) {
  const room = ws.room;
  if (!room) return;
  clearTimeout(room.timer);
  const other = room.players[ws.color === 'red' ? 'blue' : 'red'];
  if (other) { other.room = null; other.color = null; send(other, { t: 'peerLeft' }); }
  rooms.delete(room.code);
  ws.room = null;
  ws.color = null;
}

wss.on('connection', (ws) => {
  ws.room = null;
  ws.color = null;

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;

    if (m.t === 'create') {
      leave(ws);
      const code = makeCode();
      const room = { code, players: { red: ws, blue: null }, moves: { red: undefined, blue: undefined },
                     ready: { red: false, blue: false }, round: 1, timer: null };
      rooms.set(code, room);
      ws.room = room; ws.color = 'red';
      send(ws, { t: 'room', code, color: 'red' });
      armTimer(room);
      return;
    }

    if (m.t === 'join') {
      leave(ws);
      const code = String(m.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) { send(ws, { t: 'err', msg: '房间不存在' }); return; }
      if (room.players.blue) { send(ws, { t: 'err', msg: '房间已满' }); return; }
      room.players.blue = ws;
      ws.room = room; ws.color = 'blue';
      send(ws, { t: 'room', code, color: 'blue' });
      send(room.players.red, { t: 'start' });
      send(ws, { t: 'start' });
      return;
    }

    if (m.t === 'move') {
      const room = ws.room;
      if (!room || !room.players.red || !room.players.blue) return;
      if (room.ready[ws.color]) return;
      room.ready[ws.color] = true;
      room.moves[ws.color] = (m.id === null || m.to === null) ? null : { id: m.id, to: m.to };
      if (room.ready.red && room.ready.blue) broadcastTurns(room);
      return;
    }

    if (m.t === 'restart') {
      const room = ws.room;
      if (!room) return;
      room.round = 1;
      room.moves = { red: undefined, blue: undefined };
      room.ready = { red: false, blue: false };
      send(room.players.red, { t: 'restart' });
      send(room.players.blue, { t: 'restart' });
      armTimer(room);
      return;
    }

    if (m.t === 'ping') { send(ws, { t: 'pong' }); }
  });

  ws.on('close', () => leave(ws));
  ws.on('error', () => leave(ws));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('双影棋联机服务: http://127.0.0.1:' + PORT);
});
