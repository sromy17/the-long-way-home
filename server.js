// phone-fps server
// Serves the game + controller pages and relays controller input to the game
// over WebSocket. Only dependency: `ws`.
//
// Roles: clients connect to ws://<host>:8080/?role=game or ?role=controller
// (a client can also send {"type":"hello","role":"game"} as its first message).
// Controller messages are forwarded verbatim to every connected game client.

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');

const PORT = 8080;
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

function requestHandler(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/game.html';
  const filePath = path.join(ROOT, urlPath);
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end('nope'); }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(requestHandler);
const games = new Set();
const controllers = new Set();

function attachWss(httpServer) {
  const wss = new WebSocketServer({ server: httpServer });
  wss.on('connection', (ws, req) => {
  const role = new URL(req.url, 'http://x').searchParams.get('role');
  let registered = null;

  const register = (r) => {
    if (registered) return;
    registered = r;
    if (r === 'game') games.add(ws);
    else if (r === 'controller') controllers.add(ws);
    console.log(`[ws] ${r} connected (games=${games.size}, controllers=${controllers.size})`);
    // Tell games when a controller shows up / leaves so the HUD can show it.
    broadcastToGames({ type: 'controller-status', connected: controllers.size > 0 });
  };
  if (role) register(role);

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (msg.type === 'hello' && msg.role) { register(msg.role); return; }
    // Anything from a controller goes straight to the game(s).
    if (registered === 'controller' || controllers.has(ws)) {
      broadcastToGames(msg);
    }
  });

  ws.on('close', () => {
    games.delete(ws);
    const hadController = controllers.delete(ws);
    if (hadController) broadcastToGames({ type: 'controller-status', connected: controllers.size > 0 });
    console.log(`[ws] client disconnected (games=${games.size}, controllers=${controllers.size})`);
  });
  });
}
attachWss(server);

function broadcastToGames(obj) {
  const s = JSON.stringify(obj);
  for (const g of games) if (g.readyState === 1) g.send(s);
}

function lanIPs() {
  const out = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const i of ifaces || []) {
      if (i.family === 'IPv4' && !i.internal) out.push(i.address);
    }
  }
  return out;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n=== phone-fps server ===');
  console.log(`Game (this machine):  http://localhost:${PORT}/game.html`);
  for (const ip of lanIPs()) {
    console.log(`Phone controller:     http://${ip}:${PORT}/controller.html`);
    console.log(`Game (LAN):           http://${ip}:${PORT}/game.html`);
  }
  console.log('Phone and computer must be on the same Wi-Fi.');
  console.log('NOTE: iOS gyro needs a secure context — plain http:// LAN pages get NO motion data.');
  console.log('      For gyro, use the HTTPS listener below (if enabled) or open the controller on localhost.\n');
});

/* Optional HTTPS listener (gyro fix, Nov 29): iOS only delivers
   DeviceOrientation data on secure contexts, so the controller page
   needs https:// on the LAN. Fail-soft: if no cert files exist, this
   block only logs how to enable it and HTTP keeps working exactly as
   before. To enable: create certs/key.pem + certs/cert.pem in this
   folder (e.g. a local mkcert for the machine's LAN IP), restart, and
   open https://<lan-ip>:8443/controller.html on the phone. Trusting
   the local CA cert on the iPhone is a one-time manual step for the
   user — the server cannot do it for them. */
const HTTPS_PORT = 8443;
try {
  const keyPath = path.join(ROOT, 'certs', 'key.pem');
  const certPath = path.join(ROOT, 'certs', 'cert.pem');
  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    const httpsServer = https.createServer(
      { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
      requestHandler
    );
    attachWss(httpsServer);
    httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
      console.log(`[https] enabled on :${HTTPS_PORT} — gyro-capable controller:`);
      for (const ip of lanIPs()) console.log(`[https]   https://${ip}:${HTTPS_PORT}/controller.html`);
    });
  } else {
    console.log('[https] not enabled (no certs/key.pem + certs/cert.pem) — gyro on iOS will stay blocked on http://; see comment above server HTTPS block to enable.');
  }
} catch (err) {
  console.log('[https] failed to start, continuing on HTTP only:', err.message);
}
