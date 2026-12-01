// phone-fps — phone controller
// Sends joystick + buttons + gyro look-deltas to the server at ~30Hz.
// The server forwards everything to the game page.

'use strict';

const statusEl = document.getElementById('status');
const state = {
  joy: { x: 0, y: 0 },
  buttons: { fire: false, jump: false, reload: false, sprint: false, slide: false, crouch: false, inspect: false },
  look: { dyaw: 0, dpitch: 0 },   // accumulated gyro deltas, flushed each send
  sensitivity: 1.2,
};

/* ============================ websocket ============================= */
let ws = null, wsOpen = false;
function connect() {
  // Match the page protocol: an https:// page is blocked from opening a
  // plain ws:// socket (mixed content), so use wss:// there.
  const wsProto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${wsProto}//${location.host}/?role=controller`);
  ws.onopen = () => {
    wsOpen = true;
    statusEl.innerHTML = 'connected to game ✓ <span class="ok">●</span>';
  };
  ws.onclose = () => {
    wsOpen = false;
    statusEl.innerHTML = 'disconnected — retrying… <span class="bad">●</span>';
    setTimeout(connect, 1500);
  };
  ws.onerror = () => { try { ws.close(); } catch {} };
}
connect();

setInterval(() => {
  if (!wsOpen) return;
  ws.send(JSON.stringify({
    type: 'input',
    joy: state.joy,
    look: state.look,
    buttons: state.buttons,
  }));
  state.look.dyaw = 0;
  state.look.dpitch = 0;
}, 33); // ~30Hz

/* ============================= joystick ============================= */
const zone = document.getElementById('stick-zone');
const base = document.getElementById('stick-base');
const knob = document.getElementById('stick-knob');
let stickId = null;

function stickCenter() {
  const r = base.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, rad: r.width / 2 };
}
function stickMove(t) {
  const c = stickCenter();
  let dx = t.clientX - c.x, dy = t.clientY - c.y;
  const d = Math.hypot(dx, dy);
  if (d > c.rad) { dx = dx / d * c.rad; dy = dy / d * c.rad; }
  knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  state.joy.x = +(dx / c.rad).toFixed(3);
  state.joy.y = +(dy / c.rad).toFixed(3);   // push up = negative y = forward
}
function stickEnd() {
  stickId = null;
  knob.style.transform = 'translate(-50%,-50%)';
  state.joy.x = 0; state.joy.y = 0;
}
zone.addEventListener('touchstart', e => {
  e.preventDefault();
  const t = e.changedTouches[0];
  stickId = t.identifier;
  stickMove(t);
}, { passive: false });
zone.addEventListener('touchmove', e => {
  e.preventDefault();
  for (const t of e.changedTouches) if (t.identifier === stickId) stickMove(t);
}, { passive: false });
zone.addEventListener('touchend', e => {
  for (const t of e.changedTouches) if (t.identifier === stickId) stickEnd();
});
zone.addEventListener('touchcancel', stickEnd);

/* ============================== buttons ============================= */
function bindButton(id, key) {
  const btn = document.getElementById(id);
  const on = e => { e.preventDefault(); state.buttons[key] = true; btn.classList.add('pressed'); };
  const off = e => { e.preventDefault(); state.buttons[key] = false; btn.classList.remove('pressed'); };
  btn.addEventListener('touchstart', on, { passive: false });
  btn.addEventListener('touchend', off, { passive: false });
  btn.addEventListener('touchcancel', off, { passive: false });
  // Mouse fallback for desktop testing of the controller page.
  btn.addEventListener('mousedown', on);
  btn.addEventListener('mouseup', off);
  btn.addEventListener('mouseleave', off);
}
bindButton('fire-btn', 'fire');
bindButton('jump-btn', 'jump');
bindButton('reload-btn', 'reload');
// Movement v2: SPRINT and CROUCH are TOGGLES — one tap latches the
// state on (button stays lit), the next tap releases it. Tap SPRINT
// off and back on quickly to tac-sprint (same re-press rule as
// Shift). SLIDE is a momentary one-shot like JUMP.
function bindToggle(id, key) {
  const btn = document.getElementById(id);
  const flip = e => {
    e.preventDefault();
    state.buttons[key] = !state.buttons[key];
    btn.classList.toggle('pressed', state.buttons[key]);
  };
  btn.addEventListener('touchstart', flip, { passive: false });
  btn.addEventListener('mousedown', flip);
}
bindToggle('sprint-btn', 'sprint');
bindToggle('crouch-btn', 'crouch');
bindButton('slide-btn', 'slide');
bindButton('inspect-btn', 'inspect');   // weapon inspect flourish (game cancels it on fire/reload/swap)

// Stop double-tap zoom / scroll everywhere else too.
document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
document.addEventListener('gesturestart', e => e.preventDefault());

/* ============================ gyro aiming =========================== */
// DeviceOrientation gives absolute compass-ish angles. We only care about
// *deltas* from the last reading, which we turn into camera yaw/pitch.
// In landscape: alpha (rotation around z, i.e. turning the phone left/right
// like a steering wheel... actually turning your body) maps to yaw, and
// beta (tilt forward/back) maps to pitch. We use alpha for yaw and gamma
// when in landscape — simplest robust approach: use alpha deltas for yaw
// and beta deltas for pitch, which works held upright-ish in landscape.
let gyroOn = false;
let last = null;   // last {alpha, beta, gamma} reading

/* Gyro honesty pass (Nov 29): the button used to say ON the moment the
   listener was added, even when no sensor data ever arrived (the reported
   bug). Now ON is claimed only after a real non-null reading lands.
   Tuning knobs: */
const GYRO_DATA_TIMEOUT_MS = 2500;  // wait this long for the first real reading before diagnosing
let gyroGotData = false;
let gyroNullEvents = 0;
let gyroTimer = null;
const gyroNoteEl = document.getElementById('gyro-note');
const gyroBtnEl = document.getElementById('gyro-btn');
function gyroNote(text) { if (gyroNoteEl) gyroNoteEl.textContent = text || ''; }
function gyroNoDataDiagnosis() {
  // Called when the listener is on but no usable reading arrived in time.
  gyroBtnEl.textContent = '🎯 Gyro: NO DATA — tap to retry';
  if (!window.isSecureContext) {
    gyroNote('No motion data: this page is NOT a secure context. iOS only delivers gyro data on https:// (or localhost) pages — the plain http:// LAN address blocks it. Fix: serve the game over HTTPS (server.js supports it when certs exist — see ROADMAP gyro entry), open the controller from the https:// address, then tap Enable again.');
  } else if (gyroNullEvents > 0) {
    gyroNote('The browser is firing orientation events but every angle is empty (null). That usually means no motion sensor is available to the browser, or motion access is switched off in system/browser settings.');
  } else {
    gyroNote('No orientation events arrived at all. Check: Motion & Orientation access is allowed for this browser (iOS Settings → Safari / browser → Motion & Orientation Access), you are not in a private/incognito tab, and the device has a motion sensor.');
  }
}

function angleDelta(a, b) {
  // Shortest signed difference between two angles in degrees (-180..180).
  let d = a - b;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function onOrientation(e) {
  if (e.alpha === null || e.beta === null || e.gamma === null) { gyroNullEvents++; return; }
  if (!gyroGotData) {
    // First REAL reading: only now may the UI claim gyro is on.
    gyroGotData = true;
    if (gyroTimer) { clearTimeout(gyroTimer); gyroTimer = null; }
    gyroBtnEl.textContent = '🎯 Gyro Aim ON ✓';
    gyroNote('');
  }
  if (!last) { last = { alpha: e.alpha, beta: e.beta, gamma: e.gamma }; return; }
  const dAlpha = angleDelta(e.alpha, last.alpha);
  const dBeta = angleDelta(e.beta, last.beta);
  const dGamma = angleDelta(e.gamma, last.gamma);
  last = { alpha: e.alpha, beta: e.beta, gamma: e.gamma };

  // Turning your body left/right always shows up in alpha -> yaw.
  // Pitch axis depends on how the phone is held:
  //   portrait  -> tilting forward/back is beta
  //   landscape -> tilting the top edge toward/away from you is gamma
  // If an axis feels inverted on your phone, flip its sign here.
  const landscape = innerWidth > innerHeight;
  const DEG = Math.PI / 180;
  state.look.dyaw += dAlpha * DEG * state.sensitivity;
  const pitchDelta = landscape ? dGamma : dBeta;
  state.look.dpitch += pitchDelta * DEG * state.sensitivity * 0.8;
}

gyroBtnEl.addEventListener('click', async () => {
  const btn = gyroBtnEl;
  try {
    if (typeof DeviceOrientationEvent === 'undefined') {
      btn.textContent = '🎯 Gyro unsupported';
      gyroNote('This browser does not expose DeviceOrientation at all. Try Safari/Chrome on the phone itself (not an in-app webview).');
      return;
    }
    // iOS 13+ requires an explicit permission request from a user tap.
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      const res = await DeviceOrientationEvent.requestPermission();
      if (res !== 'granted') {
        btn.textContent = '🎯 Gyro denied — tap to retry';
        gyroNote('Motion permission was denied. Allow Motion & Orientation for this browser in iOS Settings, reload the page, and tap Enable again.');
        return;
      }
    }
    if (!gyroOn) {
      addEventListener('deviceorientation', onOrientation);
      gyroOn = true;
    }
    // Reset the honesty state and wait for proof of life before saying ON.
    last = null;
    gyroGotData = false;
    gyroNullEvents = 0;
    if (gyroTimer) clearTimeout(gyroTimer);
    if (!window.isSecureContext) {
      // Do not claim ON and do not wait silently: name the blocker now.
      // (The listener stays on — if data somehow arrives, onOrientation
      // will flip the button to ON ✓.)
      btn.textContent = '🎯 Gyro blocked: needs HTTPS';
      gyroNote('This page was loaded over plain http://, which is not a secure context — iOS withholds gyro data there. Serve/open the controller over https:// (server.js HTTPS mode, see ROADMAP gyro entry) and tap Enable again. Joystick + buttons still work.');
      gyroTimer = setTimeout(() => { if (!gyroGotData) gyroNoDataDiagnosis(); }, GYRO_DATA_TIMEOUT_MS);
      return;
    }
    btn.textContent = '🎯 Gyro: waiting for sensor…';
    gyroNote('Waiting for the first real motion reading… tilt the phone.');
    gyroTimer = setTimeout(() => { if (!gyroGotData) gyroNoDataDiagnosis(); }, GYRO_DATA_TIMEOUT_MS);
  } catch (err) {
    btn.textContent = '🎯 Gyro unavailable — tap to retry';
    gyroNote('Gyro setup threw an error (' + (err && err.message ? err.message : err) + '). If this page is on http://, the likely cause is the secure-context rule — see the HTTPS note in the ROADMAP gyro entry.');
    console.error(err);
  }
});

document.getElementById('recenter-btn').addEventListener('click', () => {
  // With delta-based aiming, "recenter" re-zeros the reference so the
  // next readings start fresh and clears any accumulated drift.
  last = null;
  state.look.dyaw = 0; state.look.dpitch = 0;
});

document.getElementById('sens').addEventListener('input', e => {
  state.sensitivity = parseFloat(e.target.value);
});
