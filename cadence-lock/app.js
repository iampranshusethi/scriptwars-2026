'use strict';

const REPS = 3;
const MIN_LENGTH = 6;
const FLOOR_MS = 60;
const MIN_CLEAN = 0.7;
const PROFILE_KEY = 'cadence-lock:profile';
const SETTINGS_KEY = 'cadence-lock:settings';
const HISTORY_KEY = 'cadence-lock:history';

const $ = (id) => document.getElementById(id);
const input = $('phrase');
let strokes = [];
let afterBackspace = false;

let mode = 'enroll';
let samples = [];
let enrollPhrase = '';
let profile = load(PROFILE_KEY, null);
let history = load(HISTORY_KEY, []);
const settings = { tolerance: 20, compare: 'strict', ...load(SETTINGS_KEY, {}) };

function load(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    say('Could not save: browser storage is full or blocked.');
  }
}

input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (!event.repeat) $('form').requestSubmit();
    return;
  }

  if (event.key === 'Backspace') {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey || event.altKey || hasSelection()) strokes = [];
    else strokes.pop();
    afterBackspace = strokes.length > 0;
    syncInput();
    return;
  }

  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key.length !== 1) return;

  event.preventDefault();
  if (event.repeat) return;

  if (hasSelection()) strokes = [];
  strokes.push({ char: event.key, at: performance.now(), resumed: afterBackspace });
  afterBackspace = false;
  syncInput();
});

const hasSelection = () => input.selectionStart !== input.selectionEnd;

for (const type of ['paste', 'drop', 'cut']) {
  input.addEventListener(type, (event) => {
    event.preventDefault();
    if (type !== 'cut') say('Pasting is off. The rhythm has to come from your fingers.');
  });
}
input.addEventListener('beforeinput', (event) => event.preventDefault());
input.addEventListener('input', () => syncInput());

function syncInput() {
  input.value = typedText();
  input.setSelectionRange(input.value.length, input.value.length);
  if (strokes.length === 1) {
    $('result').hidden = true;
    say('');
  }
  drawCadence();
}

const typedText = () => strokes.map((s) => s.char).join('');
function getIntervals(list) {
  const gaps = [];
  for (let i = 1; i < list.length; i++) {
    gaps.push(list[i].resumed ? null : list[i].at - list[i - 1].at);
  }
  return gaps;
}

function resetInput() {
  strokes = [];
  afterBackspace = false;
  input.value = '';
}

const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;

function scoreGap(expected, actual) {
  const error = Math.abs(actual - expected) / Math.max(expected, FLOOR_MS);
  return Math.max(0, 100 * (1 - error));
}

function scoreAttempt(expected, actual, compare) {
  const pairs = expected.map((e, i) => [e, actual[i]]).filter(([, a]) => a != null);
  if (pairs.length === 0) return { similarity: 0, clean: 0, perGap: expected.map(() => null), scale: 1 };

  const scale = compare === 'normalized' ? mean(pairs.map(([e]) => e)) / mean(pairs.map(([, a]) => a)) : 1;
  const perGap = expected.map((e, i) => (actual[i] == null ? null : scoreGap(e, actual[i] * scale)));
  return {
    similarity: mean(perGap.filter((s) => s !== null)),
    clean: pairs.length / expected.length,
    perGap,
    scale,
  };
}

const requiredScore = () => 100 - settings.tolerance;

function buildProfile(reps) {
  const everything = reps.flat().filter((gap) => gap !== null);
  return reps[0].map((_, i) => {
    const seen = reps.map((rep) => rep[i]).filter((gap) => gap !== null);
    return mean(seen.length ? seen : everything);
  });
}

async function fingerprint(text, salt) {
  const bytes = new TextEncoder().encode(salt + text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = typedText();
  const gaps = getIntervals(strokes);
  resetInput();
  if (mode === 'enroll') await enroll(text, gaps);
  else await verify(text, gaps);
  input.focus();
});

async function enroll(text, gaps) {
  if (text.length < MIN_LENGTH) {
    say(`Use at least ${MIN_LENGTH} characters, so there is some rhythm to measure.`);
    return;
  }
  if (samples.length > 0 && text !== enrollPhrase) {
    say('That is not the same passphrase. This rep was not counted.');
    return;
  }
  if (cleanShare(gaps) < MIN_CLEAN) {
    say('Too many corrections in that one. Type it again.');
    return;
  }

  enrollPhrase = text;
  samples.push(gaps);
  if (samples.length < REPS) {
    say('');
    refresh();
    return;
  }

  const salt = crypto.randomUUID();
  profile = { hash: await fingerprint(text, salt), salt, gaps: buildProfile(samples) };
  save(PROFILE_KEY, profile);
  samples = [];
  enrollPhrase = '';
  setMode('verify');
  say('Profile saved. Now try to unlock it.');
}

const cleanShare = (gaps) => gaps.filter((gap) => gap !== null).length / gaps.length;

async function verify(text, gaps) {
  if (!profile) return;
  if (!text) {
    say('Type your passphrase first.');
    return;
  }
  if ((await fingerprint(text, profile.salt)) !== profile.hash) {
    showResult(false, 0, 'wrong passphrase');
    return;
  }

  const { similarity, clean, perGap } = scoreAttempt(profile.gaps, gaps, settings.compare);
  drawCadence(text, gaps, perGap);
  if (clean < MIN_CLEAN) {
    say('Too many corrections to judge your rhythm. Try again.');
    return;
  }
  const granted = similarity >= requiredScore();
  showResult(granted, similarity, granted ? 'rhythm matches' : `needs ${requiredScore()}%`);
}

function showResult(granted, similarity, note) {
  const result = $('result');
  result.hidden = false;
  result.className = `result ${granted ? 'granted' : 'denied'}`;
  result.replaceChildren(
    element('strong', `${similarity.toFixed(1)}%`),
    element('span', `${granted ? 'UNLOCKED' : 'DENIED'}: ${note}`),
  );
  say('');
  history = [{ at: Date.now(), granted, similarity, compare: settings.compare }, ...history].slice(0, 5);
  save(HISTORY_KEY, history);
  drawHistory();
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function expectedGaps() {
  if (mode === 'verify') return profile?.gaps ?? [];
  return samples.length ? buildProfile(samples) : [];
}

function toneFor(score) {
  if (score == null) return 'var(--dim)';
  if (score >= 75) return 'var(--accent)';
  return score >= 45 ? 'var(--warn)' : 'var(--bad)';
}

function drawCadence(text = typedText(), gaps = getIntervals(strokes), perGap = null) {
  const expected = expectedGaps();
  const scores = perGap ?? scoreAttempt(expected, gaps, settings.compare).perGap;
  const ceiling = Math.max(250, ...expected.map((e) => e * 1.6));
  const height = (ms) => `${Math.min(100, (ms / ceiling) * 100)}%`;

  const beats = [];
  for (let i = 0; i < Math.max(expected.length, gaps.length); i++) {
    const beat = element('div', null, 'beat');
    const track = element('div', null, 'track');
    if (expected[i] != null) {
      const bar = element('div', null, 'expected');
      bar.style.height = height(expected[i]);
      track.append(bar);
    }
    if (gaps[i] != null) {
      const bar = element('div', null, 'actual');
      bar.style.height = height(gaps[i]);
      bar.style.setProperty('--tone', expected.length ? toneFor(scores[i]) : 'var(--accent)');
      track.append(bar);
    }
    beat.title = [
      expected[i] != null && `expected ${Math.round(expected[i])} ms`,
      gaps[i] != null && `you ${Math.round(gaps[i])} ms`,
    ]
      .filter(Boolean)
      .join(', ');
    const char = text[i + 1] ?? '·';
    beat.append(track, element('div', char === ' ' ? '␣' : char, 'char'));
    beats.push(beat);
  }

  $('cadence').replaceChildren(...beats);
  const measured = gaps.filter((gap) => gap !== null);
  $('cadence').setAttribute(
    'aria-label',
    measured.length ? `${measured.length} gaps typed, average ${Math.round(mean(measured))} milliseconds` : 'No keystrokes yet',
  );
}

function drawHistory() {
  const rows = history.map((attempt) => {
    const row = element('li');
    const time = element('time', new Date(attempt.at).toLocaleTimeString([], { hour12: false }));
    time.dateTime = new Date(attempt.at).toISOString();
    row.append(
      time,
      element('span', `${attempt.granted ? 'unlocked' : 'denied'} · ${attempt.compare}`, attempt.granted ? 'granted' : 'denied'),
      element('span', `${attempt.similarity.toFixed(1)}%`),
    );
    return row;
  });
  $('history').replaceChildren(...(rows.length ? rows : [element('li', 'nothing yet', 'empty')]));
}

function say(text) {
  $('message').textContent = text;
}

function setMode(next) {
  mode = next;
  resetInput();
  $('result').hidden = true;
  say('');
  refresh();
}

function refresh() {
  const enrolling = mode === 'enroll';
  $('tab-enroll').setAttribute('aria-pressed', String(enrolling));
  $('tab-verify').setAttribute('aria-pressed', String(!enrolling));
  $('tab-verify').disabled = !profile;
  $('entry-title').textContent = enrolling ? 'Teach it your rhythm' : 'Unlock with your rhythm';
  $('hint').textContent = enrolling
    ? `Type the same passphrase ${REPS} times, the way you normally would. Rep ${samples.length + 1} of ${REPS}.`
    : 'Same words, same rhythm. Press Enter when you are done.';
  $('submit').textContent = enrolling ? 'save rep' : 'unlock';
  $('reps').hidden = !enrolling;
  [...$('reps').children].forEach((dot, i) => dot.classList.toggle('done', i < samples.length));
  $('status').textContent = profile ? `profile saved · ${profile.gaps.length + 1} keys` : 'no profile';
  $('forget').disabled = !profile;

  $('tolerance').value = settings.tolerance;
  $('tolerance-value').textContent = `${settings.tolerance}%`;
  $('tolerance-hint').textContent = `Unlocks at ${requiredScore()}% similarity or higher.`;
  for (const radio of document.getElementsByName('mode')) radio.checked = radio.value === settings.compare;
  drawCadence();
  drawHistory();
}

$('tab-enroll').addEventListener('click', () => {
  samples = [];
  enrollPhrase = '';
  setMode('enroll');
  input.focus();
});
$('tab-verify').addEventListener('click', () => {
  setMode('verify');
  input.focus();
});
$('clear').addEventListener('click', () => {
  resetInput();
  drawCadence();
  input.focus();
});
$('tolerance').addEventListener('input', (event) => {
  settings.tolerance = Number(event.target.value);
  save(SETTINGS_KEY, settings);
  refresh();
});
for (const radio of document.getElementsByName('mode')) {
  radio.addEventListener('change', () => {
    settings.compare = radio.value;
    save(SETTINGS_KEY, settings);
    drawCadence();
  });
}
$('forget').addEventListener('click', () => {
  profile = null;
  history = [];
  localStorage.removeItem(PROFILE_KEY);
  localStorage.removeItem(HISTORY_KEY);
  samples = [];
  setMode('enroll');
});

setMode(profile ? 'verify' : 'enroll');
