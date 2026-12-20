'use strict';

const CELL = 20;
const WIDTH = GRID.width * CELL;
const HEIGHT = GRID.height * CELL;
const STORAGE_KEY = 'gatecraft:board';
const SAMPLES = 80;
const MAX_TICKS_PER_FRAME = 8;
const SVG = 'http://www.w3.org/2000/svg';

const $ = (id) => document.getElementById(id);
const board = $('board');

const SHAPES = {
  AND: { body: 'M18 8H40A22 22 0 0 1 40 52H18Z', tip: 62 },
  NAND: { body: 'M18 8H38A22 22 0 0 1 38 52H18Z', tip: 68, bubble: 64 },
  OR: { body: 'M14 8Q42 8 62 30Q42 52 14 52Q26 30 14 8Z', tip: 62 },
  NOR: { body: 'M14 8Q40 8 59 30Q40 52 14 52Q26 30 14 8Z', tip: 68, bubble: 64 },
  XOR: { body: 'M20 8Q46 8 62 30Q46 52 20 52Q32 30 20 8Z', tip: 62, extra: 'M12 8Q24 30 12 52' },
  NOT: { body: 'M20 10L54 30L20 50Z', tip: 63, bubble: 59 },
  INPUT: { body: 'M14 12H56V48H14Z', tip: 56 },
  CLOCK: { body: 'M14 12H56V48H14Z', tip: 56, extra: 'M22 37V23H32V37H42V23H48' },
  LED: { body: 'M24 30A18 18 0 1 1 60 30A18 18 0 1 1 24 30Z', tip: 60 },
};

let circuit = new Circuit();
let playing = true;
let selectedId = null;
let armedType = null;
let armedByPointer = false;
let pending = null;
let drag = null;
let undoStack = [];
let redoStack = [];
let lastSaved = '';
let samples = [];
let previousFrame = performance.now();
let budget = 0;
const gateViews = new Map();
const wireViews = new Map();

function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const pinY = (type, pin) => (TYPES[type].inputs === 1 ? 30 : pin === 0 ? 18 : 42);
const outputPoint = (gate) => ({ x: gate.column * CELL + WIDTH, y: gate.row * CELL + 30 });
const inputPoint = (gate, pin) => ({ x: gate.column * CELL, y: gate.row * CELL + pinY(gate.type, pin) });

function drawShape(type) {
  const shape = SHAPES[type];
  const parts = [];
  for (let pin = 0; pin < TYPES[type].inputs; pin++) {
    parts.push(svg('path', { class: 'lead', d: `M0 ${pinY(type, pin)}H26` }));
  }
  if (TYPES[type].output) parts.push(svg('path', { class: 'lead', d: `M${shape.tip} 30H80` }));
  parts.push(svg('path', { class: 'shape', d: shape.body }));
  if (shape.extra) parts.push(svg('path', { class: 'shape open', d: shape.extra }));
  if (shape.bubble) parts.push(svg('circle', { class: 'shape', cx: shape.bubble, cy: 30, r: 4 }));
  return parts;
}

function createGateView(gate) {
  const pins = [];
  const addPin = (x, y, kind, pin) => {
    const dot = svg('circle', { class: 'pin', cx: x, cy: y, r: 4.5 });
    const hit = svg('circle', { class: 'pin-hit', cx: x, cy: y, r: 11, 'data-pin': kind, 'data-index': pin });
    pins.push({ dot, kind, pin });
    return [hit, dot];
  };

  const kind = { LED: ' led', INPUT: ' source' }[gate.type] ?? '';
  const node = svg(
    'g',
    { class: `gate${kind}`, 'data-gate': gate.id },
    svg('rect', { class: 'area', width: WIDTH, height: HEIGHT, rx: 6 }),
    ...drawShape(gate.type),
  );
  const value = gate.type === 'INPUT' ? svg('text', { class: 'value', x: 35, y: 36 }) : null;
  if (value) node.append(value);
  const label = svg('text', { x: gate.type === 'LED' ? 42 : 36, y: HEIGHT + 9 });
  node.append(label);
  for (let pin = 0; pin < TYPES[gate.type].inputs; pin++) node.append(...addPin(0, pinY(gate.type, pin), 'input', pin));
  if (TYPES[gate.type].output) node.append(...addPin(WIDTH, 30, 'output', 0));
  return { node, pins, value, label };
}

function wirePath(a, b) {
  const reach = Math.max(40, Math.abs(b.x - a.x) / 2);
  return `M${a.x} ${a.y}C${a.x + reach} ${a.y} ${b.x - reach} ${b.y} ${b.x} ${b.y}`;
}

function rebuildBoard() {
  gateViews.clear();
  wireViews.clear();
  for (const gate of circuit.gates.values()) gateViews.set(gate.id, createGateView(gate));
  for (const wire of circuit.wires.values()) {
    const line = svg('path', { class: 'line' });
    const hit = svg('path', { class: 'hit' });
    wireViews.set(wire.id, { node: svg('g', { class: 'wire', 'data-wire': wire.id }, hit, line), line, hit });
  }
  $('gates').replaceChildren(...[...gateViews.values()].map((view) => view.node));
  $('wires').replaceChildren(...[...wireViews.values()].map((view) => view.node));
  if (!circuit.gates.has(selectedId)) selectedId = null;
  for (const gate of circuit.gates.values()) positionGate(gate);
  $('empty').hidden = circuit.gates.size > 0;
  drawSelection();
  drawSignals();
  drawScope();
}

function positionGate(gate, x = gate.column * CELL, y = gate.row * CELL) {
  const view = gateViews.get(gate.id);
  view.node.setAttribute('transform', `translate(${x} ${y})`);
  view.label.textContent = gate.label || (gate.type === 'INPUT' || gate.type === 'LED' ? '' : gate.type);
  const shiftX = x - gate.column * CELL;
  const shiftY = y - gate.row * CELL;
  const moved = (point, id) => (id === gate.id ? { x: point.x + shiftX, y: point.y + shiftY } : point);
  for (const wire of circuit.wires.values()) {
    if (wire.from !== gate.id && wire.to !== gate.id) continue;
    const start = moved(outputPoint(circuit.gates.get(wire.from)), wire.from);
    const end = moved(inputPoint(circuit.gates.get(wire.to), wire.pin), wire.to);
    const path = wirePath(start, end);
    const wireView = wireViews.get(wire.id);
    wireView.line.setAttribute('d', path);
    wireView.hit.setAttribute('d', path);
  }
}

function drawSignals() {
  const inputs = circuit.readInputs();
  for (const gate of circuit.gates.values()) {
    const view = gateViews.get(gate.id);
    const value = circuit.values.get(gate.id);
    view.node.classList.toggle('high', value === 1);
    if (view.value) view.value.textContent = value;
    for (const { dot, kind, pin } of view.pins) {
      dot.classList.toggle('high', (kind === 'output' ? value : inputs.get(gate.id)[pin]) === 1);
    }
  }
  for (const wire of circuit.wires.values()) {
    wireViews.get(wire.id).node.classList.toggle('high', circuit.values.get(wire.from) === 1);
  }
  $('tick').textContent = circuit.tick;
}

function drawSelection() {
  for (const [id, view] of gateViews) view.node.classList.toggle('selected', id === selectedId);
  const gate = circuit.gates.get(selectedId);
  $('inspector').hidden = !gate;
  if (gate && document.activeElement !== $('label')) $('label').value = gate.label;
}

function select(id) {
  selectedId = id;
  drawSelection();
}

function say(text) {
  $('message').textContent = text;
}

const snapshot = () => JSON.stringify(circuit);

function edit(change) {
  const before = snapshot();
  change();
  undoStack.push(before);
  if (undoStack.length > 100) undoStack.shift();
  redoStack = [];
  afterEdit();
}

function travel(from, to) {
  if (!from.length) return;
  cancelGesture();
  to.push(snapshot());
  circuit = Circuit.fromJSON(JSON.parse(from.pop()));
  afterEdit();
}

function afterEdit() {
  samples = [];
  rebuildBoard();
  $('undo').disabled = !undoStack.length;
  $('redo').disabled = !redoStack.length;
  persist();
}

function persist() {
  const text = snapshot();
  if (text === lastSaved) return;
  try {
    localStorage.setItem(STORAGE_KEY, text);
    lastSaved = text;
  } catch {
    say('Could not auto-save: browser storage is full or blocked.');
  }
}

function loadCircuit(next, note) {
  cancelGesture();
  edit(() => {
    circuit = next;
  });
  say(note);
}

function toBoard(event) {
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(board.getScreenCTM().inverse());
  return { x: point.x, y: point.y };
}

const snap = ({ x, y }) => ({ column: Math.round((x - WIDTH / 2) / CELL), row: Math.round((y - HEIGHT / 2) / CELL) });

function overBoard(event) {
  const box = $('board-wrap').getBoundingClientRect();
  return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
}

function arm(type) {
  cancelGesture();
  armedType = type;
  board.classList.toggle('placing', Boolean(type));
  for (const button of $('palette').children) button.setAttribute('aria-pressed', String(button.dataset.type === type));
  say(type ? `Click the board to place ${type}. Hold Shift to place several, Esc to cancel.` : '');
}

function showPreview(event) {
  const preview = $('preview');
  const visible = overBoard(event);
  preview.classList.toggle('show', visible);
  if (!visible) return;
  const { column, row } = snap(toBoard(event));
  preview.setAttribute('x', column * CELL);
  preview.setAttribute('y', row * CELL);
  preview.classList.toggle('blocked', !circuit.isFree(column, row));
}

function place(event) {
  const { column, row } = snap(toBoard(event));
  if (!circuit.isFree(column, row)) {
    say('There is no room there.');
    return;
  }
  edit(() => {
    selectedId = circuit.addGate(armedType, column, row).id;
  });
  if (!event.shiftKey) arm(null);
}

function startWire(gateId, event) {
  pending = { from: gateId, startX: event.clientX, startY: event.clientY };
  board.classList.add('wiring');
  say('Click an input pin to connect it, Esc to cancel.');
  drawPending(event);
}

function drawPending(event) {
  $('pending').setAttribute('d', wirePath(outputPoint(circuit.gates.get(pending.from)), toBoard(event)));
}

function finishWire(gateId, pin) {
  const { from } = pending;
  cancelGesture();
  edit(() => circuit.connect(from, gateId, pin));
  say('');
}

function cancelGesture() {
  if (drag) {
    gateViews.get(drag.gate.id).node.classList.remove('dragging');
    positionGate(drag.gate);
  }
  pending = null;
  drag = null;
  armedType = null;
  board.classList.remove('wiring', 'placing');
  $('pending').removeAttribute('d');
  $('preview').classList.remove('show');
  for (const button of $('palette').children) button.setAttribute('aria-pressed', 'false');
}

board.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const { pin, index } = event.target.dataset;
  const gateId = Number(event.target.closest('[data-gate]')?.dataset.gate);
  const wireId = Number(event.target.closest('[data-wire]')?.dataset.wire);

  if (armedType) {
    place(event);
  } else if (pin === 'output') {
    cancelGesture();
    startWire(gateId, event);
  } else if (pin === 'input') {
    if (pending) finishWire(gateId, Number(index));
    else say('Wires start from an output pin, on the right side of a part.');
  } else if (pending) {
    cancelGesture();
    say('');
  } else if (gateId) {
    const gate = circuit.gates.get(gateId);
    const start = toBoard(event);
    drag = { gate, start, offsetX: start.x - gate.column * CELL, offsetY: start.y - gate.row * CELL, moved: false };
    select(gateId);
  } else if (wireId) {
    edit(() => circuit.wires.delete(wireId));
    say('Wire removed.');
  } else {
    select(null);
  }
});

document.addEventListener('pointermove', (event) => {
  if (armedType) {
    showPreview(event);
  } else if (pending) {
    drawPending(event);
  } else if (drag) {
    const point = toBoard(event);
    if (!drag.moved && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < 5) return;
    drag.moved = true;
    gateViews.get(drag.gate.id).node.classList.add('dragging');
    positionGate(drag.gate, point.x - drag.offsetX, point.y - drag.offsetY);
  }
});

document.addEventListener('pointerup', (event) => {
  if (armedByPointer) {
    armedByPointer = false;
    if (armedType && overBoard(event)) place(event);
  } else if (pending && Math.hypot(event.clientX - pending.startX, event.clientY - pending.startY) > 8) {
    const target = document.elementFromPoint(event.clientX, event.clientY);
    if (target?.dataset.pin === 'input') {
      finishWire(Number(target.closest('[data-gate]').dataset.gate), Number(target.dataset.index));
    }
  } else if (drag) {
    finishDrag(event);
  }
});

document.addEventListener('pointercancel', cancelGesture);

function finishDrag(event) {
  const { gate, moved, offsetX, offsetY } = drag;
  gateViews.get(gate.id).node.classList.remove('dragging');
  drag = null;
  if (!moved) {
    if (gate.type === 'INPUT') toggleInput(gate);
    return;
  }
  const point = toBoard(event);
  const column = Math.round((point.x - offsetX) / CELL);
  const row = Math.round((point.y - offsetY) / CELL);
  if (column === gate.column && row === gate.row) {
    positionGate(gate);
  } else if (!circuit.isFree(column, row, gate.id)) {
    positionGate(gate);
    say('There is no room there.');
  } else {
    edit(() => Object.assign(gate, { column, row }));
  }
}

function toggleInput(gate) {
  circuit.setInput(gate.id, gate.on ^ 1);
  drawSignals();
  persist();
}

function removeSelected() {
  if (selectedId === null) return;
  cancelGesture();
  edit(() => circuit.removeGate(selectedId));
}

document.addEventListener('keydown', (event) => {
  if (event.target.matches('input:not([type=range])')) return;
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
    event.preventDefault();
    if (key === 'y' || event.shiftKey) travel(redoStack, undoStack);
    else travel(undoStack, redoStack);
  } else if (key === 'escape') {
    cancelGesture();
    select(null);
    say('');
  } else if (key === 'delete' || key === 'backspace') {
    removeSelected();
  } else if (key === ' ' && event.target === board) {
    event.preventDefault();
    setPlaying(!playing);
  }
});

function setPlaying(next) {
  playing = next;
  budget = 0;
  $('play').textContent = playing ? 'pause' : 'play';
  $('step').disabled = playing;
  if (!playing) persist();
}

function advance() {
  circuit.stepSimulation();
  samples.push(circuit.values);
  if (samples.length > SAMPLES) samples.shift();
}

function loop(now) {
  if (playing) {
    budget = Math.min(budget + ((now - previousFrame) / 1000) * Number($('speed').value), MAX_TICKS_PER_FRAME);
    if (budget >= 1) {
      for (; budget >= 1; budget--) advance();
      drawSignals();
      drawScope();
    }
  }
  previousFrame = now;
  requestAnimationFrame(loop);
}

function drawScope() {
  const canvas = $('scope');
  const probes = [...circuit.gates.values()].filter((gate) => ['INPUT', 'CLOCK', 'LED'].includes(gate.type)).slice(0, 8);
  const lane = 26;
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = Math.max(1, probes.length) * lane + 10;
  canvas.style.height = `${height}px`;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  context.font = '12px ui-monospace, Consolas, monospace';
  context.textBaseline = 'middle';

  const left = 90;
  const step = (width - left - 10) / SAMPLES;
  probes.forEach((gate, row) => {
    const low = 5 + row * lane + lane - 6;
    context.fillStyle = '#8592a6';
    context.fillText(gate.label || `${gate.type} ${gate.id}`, 10, low - 7);
    context.strokeStyle = circuit.values.get(gate.id) ? '#ffd166' : '#8592a6';
    context.lineWidth = 2;
    context.beginPath();
    samples.forEach((sample, i) => {
      const y = sample.get(gate.id) ? low - 14 : low;
      if (i === 0) context.moveTo(left, y);
      context.lineTo(left + i * step, y);
      context.lineTo(left + (i + 1) * step, y);
    });
    context.stroke();
  });
}

function exportFile() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(circuit, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'circuit.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    loadCircuit(Circuit.fromJSON(JSON.parse(await file.text())), `Loaded ${file.name}.`);
  } catch (error) {
    say(`Could not load ${file.name}: ${error instanceof SyntaxError ? 'it is not valid JSON' : error.message}.`);
  }
  event.target.value = '';
});

for (const type of Object.keys(TYPES)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.type = type;
  button.setAttribute('aria-pressed', 'false');
  button.append(svg('svg', { viewBox: '0 0 80 60', 'aria-hidden': 'true' }, ...drawShape(type)), type);
  button.addEventListener('pointerdown', () => {
    const next = armedType === type ? null : type;
    armedByPointer = next !== null;
    arm(next);
  });
  button.addEventListener('click', (event) => {
    if (event.detail === 0) arm(armedType === type ? null : type);
  });
  $('palette').append(button);
}

$('play').addEventListener('click', () => setPlaying(!playing));
$('step').addEventListener('click', () => {
  advance();
  drawSignals();
  drawScope();
  persist();
});
$('speed').addEventListener('input', showSpeed);
$('undo').addEventListener('click', () => travel(undoStack, redoStack));
$('redo').addEventListener('click', () => travel(redoStack, undoStack));
$('export').addEventListener('click', exportFile);
$('import').addEventListener('click', () => $('file').click());
$('delete').addEventListener('click', removeSelected);
$('clear').addEventListener('click', () => {
  if (circuit.gates.size) loadCircuit(new Circuit(), 'Board cleared. Undo brings it back.');
});

const PRESET_NOTES = {
  latch: 'Click S to set Q, then switch S off: Q stays on until you click R.',
  adder: 'Click A and B. Sum is A xor B, carry is A and B.',
  oscillator: 'Switch enable on. The loop feeds itself and never settles.',
};
$('presets').addEventListener('click', (event) => {
  const name = event.target.dataset.preset;
  if (name) loadCircuit(PRESETS[name](), PRESET_NOTES[name]);
});

$('inspector').addEventListener('submit', (event) => event.preventDefault());
$('label').addEventListener('input', () => {
  const gate = circuit.gates.get(selectedId);
  gate.label = $('label').value;
  positionGate(gate);
  persist();
});

function showSpeed() {
  $('speed-value').textContent = `${$('speed').value} t/s`;
}

function restore() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) {
    circuit = PRESETS.latch();
    say(PRESET_NOTES.latch);
    return;
  }
  try {
    circuit = Circuit.fromJSON(JSON.parse(saved));
  } catch {
    say('The saved board was damaged, so this is a fresh one.');
  }
}

restore();
showSpeed();
setPlaying(true);
afterEdit();
window.addEventListener('pagehide', persist);
window.addEventListener('resize', drawScope);
requestAnimationFrame(loop);
