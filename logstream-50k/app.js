'use strict';

const ROW = 22;
const MAX_ROWS = 60;
const OVERSCAN = 4;
const INITIAL = 50_000;
const KEEP = 200_000;
const TRIM = 20_000;

const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
const spacer = $('spacer');

let logs = LogGenerator.initial(INITIAL);
let view = logs;
let matches = [];
let currentMatch = -1;
const levels = new Set(['INFO', 'WARN', 'ERROR', 'DEBUG']);

let pattern = null;
let useRegex = false;
let pinned = true;
let expectedTop = 0;
let frame = 0;
let stopStream = null;
let debounce = 0;
const pool = [];

const textOf = (log) => `${log.service} ${log.message}`;

function testLog(log) {
  pattern.lastIndex = 0;
  return pattern.test(textOf(log));
}

function rebuild() {
  view = levels.size === 4 ? logs : logs.filter((log) => levels.has(log.level));
  rebuildMatches();
}

function rebuildMatches() {
  const selected = view[matches[currentMatch]];
  matches = [];
  if (pattern) {
    for (let i = 0; i < view.length; i++) if (testLog(view[i])) matches.push(i);
  }
  currentMatch = selected ? matches.findIndex((index) => view[index] === selected) : -1;
}

function append(batch) {
  for (const log of batch) {
    logs.push(log);
    if (view !== logs) {
      if (!levels.has(log.level)) continue;
      view.push(log);
    }
    if (pattern && testLog(log)) matches.push(view.length - 1);
  }
  countErrors(batch);
  if (logs.length > KEEP) trim();
  schedule();
}

function trim() {
  const firstVisible = view[Math.floor(viewport.scrollTop / ROW)];
  const offset = viewport.scrollTop % ROW;
  logs = logs.slice(TRIM);
  rebuild();
  spacer.style.height = `${view.length * ROW}px`;
  if (!pinned) scrollTo(Math.max(0, view.indexOf(firstVisible)) * ROW + offset);
}

function scrollTo(top) {
  viewport.scrollTop = top;
  expectedTop = viewport.scrollTop;
}

const bottomTop = () => Math.max(0, viewport.scrollHeight - viewport.clientHeight);

function setPinned(next) {
  pinned = next;
  $('latest').hidden = pinned;
}

viewport.addEventListener(
  'scroll',
  () => {
    if (Math.abs(viewport.scrollTop - expectedTop) > 1) {
      expectedTop = viewport.scrollTop;
      setPinned(bottomTop() - viewport.scrollTop < ROW);
    }
    schedule();
  },
  { passive: true },
);

viewport.addEventListener(
  'wheel',
  (event) => {
    if (event.deltaY < 0 && viewport.scrollTop > 0) setPinned(false);
  },
  { passive: true },
);

function getVisibleRange(scrollTop, height, total) {
  const count = Math.min(MAX_ROWS, Math.ceil(height / ROW) + 1 + OVERSCAN * 2);
  const start = Math.max(0, Math.min(Math.floor(scrollTop / ROW) - OVERSCAN, total - count));
  return { start, end: Math.min(total, start + count) };
}

function createRow() {
  const node = document.createElement('div');
  node.className = 'log-row';
  const parts = ['id', 'time', 'level', 'service', 'message'].map((name) => {
    const part = document.createElement('span');
    part.className = name;
    node.append(part);
    return part;
  });
  return { node, parts, log: null, index: -1, pattern: null, current: false };
}

function resizePool(size) {
  while (pool.length > size) pool.pop().node.remove();
  while (pool.length < size) {
    const row = createRow();
    pool.push(row);
    spacer.append(row.node);
  }
}

function fillRow(row, log, index) {
  const current = matches[currentMatch] === index;
  if (row.index !== index) {
    row.index = index;
    row.node.style.transform = `translateY(${index * ROW}px)`;
  }
  if (row.current !== current) {
    row.current = current;
    row.node.classList.toggle('current', current);
  }
  if (row.log === log && row.pattern === pattern) return;
  row.log = log;
  row.pattern = pattern;

  const [id, time, level, service, message] = row.parts;
  row.node.dataset.level = log.level;
  id.textContent = `#${log.id}`;
  time.textContent = formatTime(log.time);
  level.textContent = log.level;
  if (pattern) {
    const split = log.service.length + 1;
    const ranges = matchRanges(textOf(log));
    highlight(service, log.service, ranges, 0);
    highlight(message, log.message, ranges, split);
    message.title = log.message;
  } else {
    service.textContent = log.service;
    message.textContent = log.message;
    message.title = log.message;
  }
}

function matchRanges(text) {
  return Array.from(text.matchAll(pattern), (match) => [match.index, match.index + match[0].length]);
}

function highlight(target, text, ranges, offset) {
  const pieces = [];
  let cursor = 0;
  for (const [from, to] of ranges) {
    const start = Math.max(cursor, from - offset);
    const end = Math.min(text.length, to - offset);
    if (end <= start) continue;
    pieces.push(text.slice(cursor, start));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start, end);
    pieces.push(mark);
    cursor = end;
  }
  pieces.push(text.slice(cursor));
  target.replaceChildren(...pieces);
}

function formatTime(time) {
  const date = new Date(time);
  const pad = (value, size = 2) => String(value).padStart(size, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

function schedule() {
  frame ||= requestAnimationFrame(render);
}

function render() {
  frame = 0;
  spacer.style.height = `${view.length * ROW}px`;

  if (pinned) {
    const distance = bottomTop() - viewport.scrollTop;
    if (distance > viewport.clientHeight || distance < 2) scrollTo(bottomTop());
    else scrollTo(viewport.scrollTop + Math.max(1, distance * 0.25));
    if (bottomTop() - viewport.scrollTop >= 2) schedule();
  }

  const { start, end } = getVisibleRange(viewport.scrollTop, viewport.clientHeight, view.length);
  resizePool(end - start);
  for (let index = start; index < end; index++) fillRow(pool[index % pool.length], view[index], index);
  drawStats();
}

function drawStats() {
  $('total').textContent = logs.length.toLocaleString('en-IN');
  $('filtered').textContent = view.length.toLocaleString('en-IN');
  $('nodes').textContent = document.querySelectorAll('.log-row').length;
  $('empty').hidden = view.length > 0;
  $('previous').disabled = $('next').disabled = matches.length === 0;
  if ($('query').getAttribute('aria-invalid') === 'true') return;
  const total = matches.length.toLocaleString('en-IN');
  $('matches').textContent = !pattern ? '' : currentMatch >= 0 ? `${currentMatch + 1} of ${total}` : `${total} matches`;
}

function compileSearch() {
  clearTimeout(debounce);
  debounce = 0;
  const input = $('query');
  const text = input.value;
  input.setAttribute('aria-invalid', 'false');
  try {
    pattern = text ? new RegExp(useRegex ? text : escapeRegex(text), 'gi') : null;
  } catch {
    pattern = null;
    input.setAttribute('aria-invalid', 'true');
    $('matches').textContent = 'invalid regex';
  }
  currentMatch = -1;
  rebuildMatches();
  schedule();
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function goToMatch(direction) {
  if (!matches.length) return;
  if (currentMatch === -1) {
    const top = Math.floor(viewport.scrollTop / ROW);
    const after = matches.findIndex((index) => index >= top);
    if (direction > 0) currentMatch = after === -1 ? 0 : after;
    else currentMatch = after <= 0 ? matches.length - 1 : after - 1;
  } else {
    currentMatch = (currentMatch + direction + matches.length) % matches.length;
  }
  setPinned(false);
  scrollTo(matches[currentMatch] * ROW - viewport.clientHeight / 2 + ROW / 2);
  schedule();
}

function changeLevels(level) {
  const anchor = view[Math.floor(viewport.scrollTop / ROW)];
  if (!levels.delete(level)) levels.add(level);
  rebuild();
  spacer.style.height = `${view.length * ROW}px`;
  if (!pinned && anchor) {
    const index = view.findIndex((log) => log.id >= anchor.id);
    scrollTo((index === -1 ? view.length : index) * ROW);
  }
  schedule();
}

function toggleStream() {
  if (stopStream) {
    stopStream();
    stopStream = null;
  } else {
    stopStream = LogGenerator.stream(append, 25);
  }
  $('toggle').textContent = stopStream ? 'pause' : 'resume';
}

const errors = Array(60).fill(0);
function countErrors(batch) {
  errors[59] += batch.filter((log) => log.level === 'ERROR').length;
}

function drawSpark() {
  const canvas = $('spark');
  const context = canvas.getContext('2d');
  const peak = Math.max(4, ...errors);
  const step = canvas.width / errors.length;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#ff7b72';
  errors.forEach((count, i) => {
    const height = (count / peak) * canvas.height;
    context.fillRect(i * step, canvas.height - height, step - 1, height);
  });
}

setInterval(() => {
  drawSpark();
  errors.shift();
  errors.push(0);
}, 1000);

$('levels').addEventListener('click', (event) => {
  const { level } = event.target.dataset;
  if (!level) return;
  changeLevels(level);
  event.target.setAttribute('aria-pressed', String(levels.has(level)));
});

$('query').addEventListener('input', () => {
  clearTimeout(debounce);
  debounce = setTimeout(compileSearch, 120);
});
$('search').addEventListener('submit', (event) => {
  event.preventDefault();
  if (debounce) compileSearch();
  goToMatch(1);
});
$('query').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && event.shiftKey) {
    event.preventDefault();
    goToMatch(-1);
  }
});

$('previous').addEventListener('click', () => goToMatch(-1));
$('regex').addEventListener('click', () => {
  useRegex = !useRegex;
  $('regex').setAttribute('aria-pressed', String(useRegex));
  compileSearch();
});
$('latest').addEventListener('click', () => {
  setPinned(true);
  schedule();
});
$('toggle').addEventListener('click', toggleStream);
new ResizeObserver(schedule).observe(viewport);

toggleStream();
schedule();
