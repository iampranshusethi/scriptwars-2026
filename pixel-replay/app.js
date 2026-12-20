'use strict';

const SIZE = 16;
const STORAGE_KEY = 'pixel-replay:board';
const STEP_MS = 45;
const MAX_STROKE_MS = 1200;
const PALETTE = [
  '#f7f7f2', '#9aa5b1', '#4a5568', '#1f2430', '#ff5d5d', '#ff9e64',
  '#ffd166', '#7ee787', '#2a9d6f', '#56c7ff', '#4361ee', '#c77dff',
];

const $ = (id) => document.getElementById(id);
const grid = $('grid');

let cells = Array(SIZE * SIZE).fill(null);
let undoStack = [];
let redoStack = [];

let tool = 'pen';
let color = PALETTE[5];
let speed = 1;
let stroke = null;
let replay = null;
let cursor = 0;

for (let i = 0; i < cells.length; i++) grid.append(document.createElement('i'));

const paintCell = (index, value) => {
  grid.children[index].style.background = value ?? '';
};
const render = () => cells.forEach((value, index) => paintCell(index, value));

function record(action) {
  undoStack.push(action);
  redoStack = [];
  afterEdit();
}

function undo() {
  if (replay || stroke || !undoStack.length) return;
  const action = undoStack.pop();
  for (const { index, from } of action.changes) setCell(index, from);
  redoStack.push(action);
  afterEdit();
}

function redo() {
  if (replay || stroke || !redoStack.length) return;
  const action = redoStack.pop();
  for (const { index, to } of action.changes) setCell(index, to);
  undoStack.push(action);
  afterEdit();
}

function setCell(index, value) {
  cells[index] = value;
  paintCell(index, value);
}

function afterEdit() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ cells, undoStack, redoStack }));
  } catch {
    setStatus('not saved: browser storage is full');
  }
  refresh();
}

function beginStroke(index) {
  stroke = { value: tool === 'eraser' ? null : color, changes: new Map(), last: null };
  extendStroke(index);
}

function extendStroke(index) {
  if (index === null) {
    stroke.last = null;
    return;
  }
  for (const step of cellsBetween(stroke.last ?? index, index)) {
    if (stroke.changes.has(step) || cells[step] === stroke.value) continue;
    stroke.changes.set(step, { index: step, from: cells[step], to: stroke.value });
    setCell(step, stroke.value);
  }
  stroke.last = index;
}

function endStroke() {
  if (!stroke) return;
  const changes = [...stroke.changes.values()];
  stroke = null;
  if (changes.length) record({ kind: 'stroke', changes });
}
function cellsBetween(a, b) {
  let x = a % SIZE;
  let y = Math.floor(a / SIZE);
  const endX = b % SIZE;
  const endY = Math.floor(b / SIZE);
  const dx = Math.abs(endX - x);
  const dy = -Math.abs(endY - y);
  const stepX = x < endX ? 1 : -1;
  const stepY = y < endY ? 1 : -1;
  let error = dx + dy;
  const line = [];
  while (true) {
    line.push(y * SIZE + x);
    if (x === endX && y === endY) return line;
    const doubled = 2 * error;
    if (doubled >= dy) {
      error += dy;
      x += stepX;
    }
    if (doubled <= dx) {
      error += dx;
      y += stepY;
    }
  }
}

function floodFill(start) {
  const from = cells[start];
  if (from === color) return;
  const queue = [start];
  const seen = new Set(queue);
  for (const index of queue) {
    const x = index % SIZE;
    const neighbours = [
      x > 0 && index - 1,
      x < SIZE - 1 && index + 1,
      index >= SIZE && index - SIZE,
      index < SIZE * (SIZE - 1) && index + SIZE,
    ];
    for (const next of neighbours) {
      if (next === false || seen.has(next) || cells[next] !== from) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  for (const index of queue) setCell(index, color);
  record({ kind: 'fill', changes: queue.map((index) => ({ index, from, to: color })) });
}

function cellAt(event) {
  const box = grid.getBoundingClientRect();
  const x = Math.floor(((event.clientX - box.left) / box.width) * SIZE);
  const y = Math.floor(((event.clientY - box.top) / box.height) * SIZE);
  return x >= 0 && y >= 0 && x < SIZE && y < SIZE ? y * SIZE + x : null;
}

grid.addEventListener('pointerdown', (event) => {
  if (replay || stroke || event.button !== 0) return;
  const index = cellAt(event);
  if (index === null) return;
  moveCursor(index);
  if (tool === 'fill') {
    floodFill(index);
    return;
  }
  grid.setPointerCapture(event.pointerId);
  beginStroke(index);
});
grid.addEventListener('pointermove', (event) => {
  if (stroke) extendStroke(cellAt(event));
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  grid.addEventListener(type, endStroke);
}

function startReplay() {
  const lastClear = undoStack.findLastIndex((action) => action.kind === 'clear');
  const steps = undoStack.slice(lastClear + 1).flatMap((action) =>
    action.changes.map(({ index, to }) => ({ index, to, wait: Math.min(STEP_MS, MAX_STROKE_MS / action.changes.length) })),
  );
  if (!steps.length) return;

  for (let i = 0; i < cells.length; i++) paintCell(i, null);
  replay = { steps, position: 0, budget: 0, previous: performance.now(), frame: 0 };
  replay.frame = requestAnimationFrame(tickReplay);
  refresh();
}

function tickReplay(now) {
  replay.budget += (now - replay.previous) * speed;
  replay.previous = now;
  while (replay.position < replay.steps.length && replay.budget >= replay.steps[replay.position].wait) {
    const step = replay.steps[replay.position++];
    replay.budget -= step.wait;
    paintCell(step.index, step.to);
  }
  $('progress').value = replay.position / replay.steps.length;
  if (replay.position === replay.steps.length) stopReplay();
  else replay.frame = requestAnimationFrame(tickReplay);
}
function stopReplay() {
  if (!replay) return;
  cancelAnimationFrame(replay.frame);
  replay = null;
  render();
  refresh();
}

function clearBoard() {
  stopReplay();
  const changes = cells.flatMap((from, index) => (from === null ? [] : [{ index, from, to: null }]));
  if (!changes.length) return;
  for (const { index } of changes) setCell(index, null);
  record({ kind: 'clear', changes });
}

function exportPng() {
  const scale = 32;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE * scale;
  const context = canvas.getContext('2d');
  cells.forEach((value, index) => {
    if (!value) return;
    context.fillStyle = value;
    context.fillRect((index % SIZE) * scale, Math.floor(index / SIZE) * scale, scale, scale);
  });
  const link = document.createElement('a');
  link.download = 'pixel-replay.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
}

function moveCursor(index) {
  grid.children[cursor].classList.remove('cursor');
  cursor = index;
  grid.children[cursor].classList.add('cursor');
}

function pickTool(next) {
  tool = next;
  refresh();
}

function pickColor(next) {
  color = next;
  if (tool === 'eraser') tool = 'pen';
  refresh();
}

const setStatus = (text) => {
  $('status').textContent = text;
};

function refresh() {
  const painted = cells.filter(Boolean).length;
  setStatus(replay ? `replaying at ${speed}x` : `${painted} px · ${undoStack.length} actions · saved`);
  document.body.classList.toggle('replaying', Boolean(replay));
  $('undo').disabled = Boolean(replay) || !undoStack.length;
  $('redo').disabled = Boolean(replay) || !redoStack.length;
  $('replay').disabled = !replay && !painted;
  $('replay').textContent = replay ? 'stop' : 'replay';
  if (!replay) $('progress').value = 0;
  for (const button of document.querySelectorAll('[data-tool]')) {
    button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    button.disabled = Boolean(replay);
  }
  for (const button of document.querySelectorAll('[data-speed]')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === speed));
  }
  for (const button of $('palette').children) {
    button.setAttribute('aria-pressed', String(button.dataset.color === color));
  }
}

for (const value of PALETTE) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.color = value;
  button.style.setProperty('--swatch', value);
  button.setAttribute('aria-label', value);
  $('palette').append(button);
}

$('palette').addEventListener('click', (event) => {
  const value = event.target.dataset.color;
  if (value) pickColor(value);
});
$('custom').addEventListener('input', (event) => pickColor(event.target.value));
$('undo').addEventListener('click', undo);
$('redo').addEventListener('click', redo);
$('clear').addEventListener('click', clearBoard);
$('export').addEventListener('click', exportPng);
$('replay').addEventListener('click', () => (replay ? stopReplay() : startReplay()));
for (const button of document.querySelectorAll('[data-tool]')) {
  button.addEventListener('click', () => pickTool(button.dataset.tool));
}
for (const button of document.querySelectorAll('[data-speed]')) {
  button.addEventListener('click', () => {
    speed = Number(button.dataset.speed);
    refresh();
  });
}

grid.addEventListener('keydown', (event) => {
  const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -SIZE, ArrowDown: SIZE };
  if (event.key in moves) {
    event.preventDefault();
    const x = cursor % SIZE;
    const next = cursor + moves[event.key];
    const wraps = (event.key === 'ArrowLeft' && x === 0) || (event.key === 'ArrowRight' && x === SIZE - 1);
    if (!wraps && next >= 0 && next < cells.length) moveCursor(next);
  } else if ((event.key === ' ' || event.key === 'Enter') && !replay) {
    event.preventDefault();
    if (tool === 'fill') {
      floodFill(cursor);
    } else {
      beginStroke(cursor);
      endStroke();
    }
  }
});

document.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (event.ctrlKey || event.metaKey) {
    if (key === 'z' && !event.shiftKey) undo();
    else if (key === 'y' || key === 'z') redo();
    else return;
    event.preventDefault();
    return;
  }
  const shortcut = { b: 'pen', e: 'eraser', f: 'fill' }[key];
  if (shortcut && !replay) pickTool(shortcut);
});

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved?.cells?.length !== cells.length) return;
    cells = saved.cells;
    undoStack = saved.undoStack ?? [];
    redoStack = saved.redoStack ?? [];
  } catch {
    localStorage.removeItem(STORAGE_KEY);
  }
}

restore();
render();
moveCursor(0);
refresh();
