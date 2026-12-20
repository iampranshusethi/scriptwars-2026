'use strict';

const HEARTBEAT_MS = 200;
const PEER_TIMEOUT_MS = 1300;
const HANDOFF_TIMEOUT_MS = 350;
const ORPHAN_MS = 900;
const GAP_X = 90;
const GAP_Y = 190;
const RADIUS = 22;
const MAX_SPEED = 2600;
const MAX_STEP = 1 / 30;

const $ = (id) => document.getElementById(id);
const canvas = $('stage');
const context = canvas.getContext('2d');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const id = crypto.randomUUID();
const bornAt = Date.now();
const channel = new BroadcastChannel('portaltab-sync');
const peers = new Map();
const acceptedHandoffs = new Set();

let ball = null;
let ghost = null;
let outgoing = null;
let grab = null;
let portals = [];
let trail = [];
let calibration = null;
let lastBallSeen = performance.now();
let previousFrame = performance.now();
let frame = 0;

const send = (message) => channel.postMessage({ ...message, from: id });
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function windowBounds() {
  const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
  const chrome = Math.max(0, window.outerHeight - window.innerHeight - border);
  const moved = !calibration || calibration.screenX !== window.screenX || calibration.screenY !== window.screenY;
  return {
    x: window.screenX + (moved ? border : calibration.offsetX),
    y: window.screenY + (moved ? chrome : calibration.offsetY),
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

function calibrate(event) {
  calibration = {
    screenX: window.screenX,
    screenY: window.screenY,
    offsetX: event.screenX - event.clientX - window.screenX,
    offsetY: event.screenY - event.clientY - window.screenY,
  };
}

function findPortals(me) {
  const found = [];
  for (const [peerId, peer] of peers) {
    const other = peer.bounds;
    const top = Math.max(me.y, other.y) - me.y;
    const bottom = Math.min(me.y + me.height, other.y + other.height) - me.y;
    const left = Math.max(me.x, other.x) - me.x;
    const right = Math.min(me.x + me.width, other.x + other.width) - me.x;

    if (bottom - top > RADIUS * 2) {
      if (Math.abs(other.x - (me.x + me.width)) <= GAP_X) found.push({ side: 'right', peerId, start: top, end: bottom });
      if (Math.abs(me.x - (other.x + other.width)) <= GAP_X) found.push({ side: 'left', peerId, start: top, end: bottom });
    }
    if (right - left > RADIUS * 2) {
      if (Math.abs(other.y - (me.y + me.height)) <= GAP_Y) found.push({ side: 'bottom', peerId, start: left, end: right });
      if (Math.abs(me.y - (other.y + other.height)) <= GAP_Y) found.push({ side: 'top', peerId, start: left, end: right });
    }
  }
  return found;
}

const portalAt = (side, position) =>
  portals.find((portal) => portal.side === side && position >= portal.start && position <= portal.end);

function handOff(portal, beyond) {
  const me = windowBounds();
  const message = {
    type: 'handoff',
    to: portal.peerId,
    handoffId: crypto.randomUUID(),
    sentAt: Date.now(),
    side: portal.side,
    beyond,
    along: portal.side === 'left' || portal.side === 'right' ? me.y + ball.y : me.x + ball.x,
    vx: ball.vx,
    vy: ball.vy,
  };
  outgoing = { message, ball, startedAt: performance.now() };
  ball = null;
  trail = [];
  send(message);
}

function receiveHandoff(message) {
  if (acceptedHandoffs.has(message.handoffId) || Date.now() - message.sentAt > HANDOFF_TIMEOUT_MS) return;
  acceptedHandoffs.add(message.handoffId);
  if (acceptedHandoffs.size > 50) acceptedHandoffs.delete(acceptedHandoffs.values().next().value);

  const me = windowBounds();
  const { x, y } = enter(message, me);
  ball = {
    x,
    y,
    vx: message.vx,
    vy: message.vy,
  };
  ghost = null;
  outgoing = null;
  send({ type: 'ack', to: message.from, handoffId: message.handoffId });
}

function enter({ side, beyond, along }, me) {
  if (side === 'right') return { x: beyond, y: clamp(along - me.y, RADIUS, me.height - RADIUS) };
  if (side === 'left') return { x: me.width - beyond, y: clamp(along - me.y, RADIUS, me.height - RADIUS) };
  if (side === 'bottom') return { x: clamp(along - me.x, RADIUS, me.width - RADIUS), y: beyond };
  return { x: clamp(along - me.x, RADIUS, me.width - RADIUS), y: me.height - beyond };
}

channel.addEventListener('message', ({ data }) => {
  if (data.to && data.to !== id) return;
  switch (data.type) {
    case 'hello':
    case 'heartbeat':
      peers.set(data.from, { bounds: data.bounds, seenAt: performance.now(), bornAt: data.bornAt });
      if (data.hasBall) {
        lastBallSeen = performance.now();
        if (ball && !grab && data.bornAt < bornAt) ball = null;
      }
      if (data.type === 'hello') beat();
      break;
    case 'bye':
      peers.delete(data.from);
      break;
    case 'handoff':
      receiveHandoff(data);
      break;
    case 'ack':
      if (outgoing?.message.handoffId === data.handoffId) outgoing = null;
      break;
    case 'ghost':
      ghost = { ...enter(data, windowBounds()), until: performance.now() + 60 };
      break;
    case 'claim':
      ball = null;
      grab = null;
      outgoing = null;
      trail = [];
      lastBallSeen = performance.now();
      break;
  }
});

function beat(type = 'heartbeat') {
  send({ type, bounds: windowBounds(), bornAt, hasBall: Boolean(ball || outgoing) });
}

function checkPeers() {
  const now = performance.now();
  for (const [peerId, peer] of peers) {
    if (now - peer.seenAt > PEER_TIMEOUT_MS) peers.delete(peerId);
  }
  if (ball || outgoing) lastBallSeen = now;
  const oldest = [...peers.values()].every((peer) => bornAt <= peer.bornAt);
  if (oldest && now - lastBallSeen > ORPHAN_MS) spawn();
}

function spawn() {
  const angle = (Math.random() - 0.5) * 1.2;
  ball = {
    x: window.innerWidth / 2,
    y: window.innerHeight * 0.62,
    vx: Math.cos(angle) * 420,
    vy: Math.sin(angle) * 420,
  };
  trail = [];
  outgoing = null;
  lastBallSeen = performance.now();
  beat();
}

function moveBall(dt) {
  const { innerWidth: width, innerHeight: height } = window;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  const exits = [
    { side: 'right', beyond: ball.x - width, along: ball.y, leaving: ball.vx > 0 },
    { side: 'left', beyond: -ball.x, along: ball.y, leaving: ball.vx < 0 },
    { side: 'bottom', beyond: ball.y - height, along: ball.x, leaving: ball.vy > 0 },
    { side: 'top', beyond: -ball.y, along: ball.x, leaving: ball.vy < 0 },
  ];

  for (const exit of exits) {
    if (exit.beyond <= -RADIUS) continue;
    const portal = portalAt(exit.side, exit.along);
    if (!portal) {
      bounce(exit.side, width, height);
    } else if (exit.leaving && exit.beyond >= 0) {
      handOff(portal, exit.beyond);
      return;
    } else {
      const me = windowBounds();
      const horizontal = exit.side === 'left' || exit.side === 'right';
      send({
        type: 'ghost',
        to: portal.peerId,
        side: exit.side,
        beyond: exit.beyond,
        along: horizontal ? me.y + ball.y : me.x + ball.x,
      });
    }
  }
}

function bounce(side, width, height) {
  if (side === 'right') {
    ball.x = width - RADIUS;
    ball.vx = -Math.abs(ball.vx);
  } else if (side === 'left') {
    ball.x = RADIUS;
    ball.vx = Math.abs(ball.vx);
  } else if (side === 'bottom') {
    ball.y = height - RADIUS;
    ball.vy = -Math.abs(ball.vy);
  } else {
    ball.y = RADIUS;
    ball.vy = Math.abs(ball.vy);
  }
}

function loop(now) {
  const dt = Math.min((now - previousFrame) / 1000, MAX_STEP);
  previousFrame = now;
  portals = findPortals(windowBounds());

  if (outgoing && now - outgoing.startedAt > HANDOFF_TIMEOUT_MS + 100) {
    ball = outgoing.ball;
    peers.delete(outgoing.message.to);
    portals = findPortals(windowBounds());
    outgoing = null;
    bounceBack();
  }
  if (ball && !grab) moveBall(dt);
  if (ball && !reducedMotion.matches) {
    trail.push({ x: ball.x, y: ball.y });
    if (trail.length > 14) trail.shift();
  }

  draw(now);
  frame = requestAnimationFrame(loop);
}

function bounceBack() {
  ball.x = clamp(ball.x, RADIUS, window.innerWidth - RADIUS);
  ball.y = clamp(ball.y, RADIUS, window.innerHeight - RADIUS);
  ball.vx *= -1;
}

canvas.addEventListener('pointerdown', (event) => {
  calibrate(event);
  if (!ball || Math.hypot(event.clientX - ball.x, event.clientY - ball.y) > RADIUS * 2.2) return;
  canvas.setPointerCapture(event.pointerId);
  canvas.classList.add('holding');
  grab = { points: [] };
  drag(event);
});

canvas.addEventListener('pointermove', (event) => {
  calibrate(event);
  if (grab) drag(event);
});

function drag(event) {
  if (!ball) return;
  ball.x = clamp(event.clientX, RADIUS, window.innerWidth - RADIUS);
  ball.y = clamp(event.clientY, RADIUS, window.innerHeight - RADIUS);
  const now = performance.now();
  grab.points.push({ x: event.clientX, y: event.clientY, at: now });
  grab.points = grab.points.filter((point) => now - point.at < 90);
}

function release() {
  if (!grab) return;
  canvas.classList.remove('holding');
  const { points } = grab;
  grab = null;
  if (!ball) return;
  const first = points[0];
  const last = points.at(-1);
  const seconds = first && performance.now() - last.at < 60 ? (last.at - first.at) / 1000 : 0;
  ball.vx = seconds > 0.005 ? (last.x - first.x) / seconds : 0;
  ball.vy = seconds > 0.005 ? (last.y - first.y) / seconds : 0;
  const speed = Math.hypot(ball.vx, ball.vy);
  if (speed > MAX_SPEED) {
    ball.vx *= MAX_SPEED / speed;
    ball.vy *= MAX_SPEED / speed;
  }
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

function resize() {
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * ratio);
  canvas.height = Math.round(window.innerHeight * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  calibration = null;
  if (ball) {
    ball.x = clamp(ball.x, RADIUS, window.innerWidth - RADIUS);
    ball.y = clamp(ball.y, RADIUS, window.innerHeight - RADIUS);
  }
  beat();
}

function draw(now) {
  const { innerWidth: width, innerHeight: height } = window;
  context.clearRect(0, 0, width, height);
  drawDots(width, height);
  for (const portal of portals) drawPortal(portal, width, height, now);

  trail.forEach((point, i) => {
    context.globalAlpha = (i / trail.length) * 0.25;
    drawDisc(point.x, point.y, RADIUS * (0.4 + (0.6 * i) / trail.length));
  });
  context.globalAlpha = 1;
  if (ghost && ghost.until > now) drawDisc(ghost.x, ghost.y, RADIUS);
  if (ball) drawDisc(ball.x, ball.y, RADIUS);
  drawHud();
}

function drawDots(width, height) {
  context.fillStyle = '#1a212d';
  for (let x = 20; x < width; x += 40) {
    for (let y = 20; y < height; y += 40) context.fillRect(x, y, 2, 2);
  }
}

function drawPortal({ side, start, end }, width, height, now) {
  const pulse = reducedMotion.matches ? 0.5 : 0.5 + Math.sin(now / 350) * 0.15;
  const depth = 46;
  const vertical = side === 'left' || side === 'right';
  const near = side === 'right' ? width : side === 'bottom' ? height : 0;
  const far = side === 'right' || side === 'bottom' ? near - depth : depth;
  const gradient = vertical
    ? context.createLinearGradient(near, 0, far, 0)
    : context.createLinearGradient(0, near, 0, far);
  gradient.addColorStop(0, `rgb(86 199 255 / ${pulse})`);
  gradient.addColorStop(1, 'rgb(86 199 255 / 0)');
  context.fillStyle = gradient;
  if (vertical) context.fillRect(Math.min(near, far), start, depth, end - start);
  else context.fillRect(start, Math.min(near, far), end - start, depth);

  context.fillStyle = '#56c7ff';
  const edge = side === 'right' || side === 'bottom' ? near - 3 : 0;
  if (vertical) context.fillRect(edge, start, 3, end - start);
  else context.fillRect(start, edge, end - start, 3);
}

function drawDisc(x, y, radius) {
  const shade = context.createRadialGradient(x - radius * 0.35, y - radius * 0.35, radius * 0.1, x, y, radius);
  shade.addColorStop(0, '#fff1c2');
  shade.addColorStop(1, '#ffb703');
  context.fillStyle = shade;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
}

function setText(node, text, on = false) {
  if (node.textContent !== text) node.textContent = text;
  node.classList.toggle('on', on);
}

function drawHud() {
  const sides = [...new Set(portals.map((portal) => portal.side))];
  const names = [...peers.keys()].map((peerId) => peerId.slice(0, 4)).join(', ');
  setText($('peer'), names ? `connected to ${names}` : 'waiting for a second window', peers.size > 0);
  setText($('portal'), sides.length ? `open on the ${sides.join(' and ')}` : 'closed, all walls solid', sides.length > 0);
  const away = peers.size ? 'in the other window' : 'coming back';
  setText($('ball'), ball ? `here, ${Math.round(Math.hypot(ball.vx, ball.vy))} px/s` : away, Boolean(ball));
  $('tip').hidden = sides.length > 0;
}

$('window-id').textContent = id.slice(0, 4);
$('spawn').addEventListener('click', () => {
  send({ type: 'claim' });
  grab = null;
  spawn();
});
$('open').addEventListener('click', () => {
  const half = Math.floor(screen.availWidth / 2);
  window.open(
    location.href,
    '_blank',
    `popup,left=${(screen.availLeft ?? 0) + half},top=${screen.availTop ?? 0},width=${half},height=${screen.availHeight}`,
  );
});

const heartbeat = setInterval(() => {
  beat();
  checkPeers();
}, HEARTBEAT_MS);

let closed = false;
function teardown() {
  if (closed) return;
  closed = true;
  send({ type: 'bye' });
  clearInterval(heartbeat);
  cancelAnimationFrame(frame);
  channel.close();
}
window.addEventListener('beforeunload', teardown);
window.addEventListener('pagehide', teardown);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
window.addEventListener('resize', resize);

resize();
beat('hello');
frame = requestAnimationFrame(loop);
