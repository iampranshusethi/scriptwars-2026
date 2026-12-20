'use strict';

const LogGenerator = (() => {
  const SERVICES = ['api-gateway', 'auth', 'payments', 'search', 'mailer', 'scheduler', 'cdn-edge', 'postgres'];
  const LEVELS = [
    ['INFO', 0.62],
    ['DEBUG', 0.2],
    ['WARN', 0.12],
    ['ERROR', 0.06],
  ];
  const MESSAGES = {
    INFO: [
      (r) => `GET /v1/orders/${r(9999)} 200 in ${r(180)}ms`,
      (r) => `user ${r(50000)} signed in from 10.0.${r(255)}.${r(255)}`,
      (r) => `job nightly-report#${r(400)} finished in ${r(90)}s`,
      (r) => `cache warmed, ${r(8000)} keys loaded`,
    ],
    DEBUG: [
      (r) => `query plan cost=${r(900)} rows=${r(20000)}`,
      (r) => `retry backoff set to ${r(3000)}ms`,
      (r) => `session token refreshed, ttl=${r(3600)}s`,
    ],
    WARN: [
      (r) => `slow response: POST /v1/checkout took ${800 + r(2200)}ms`,
      (r) => `connection pool at ${80 + r(19)}% capacity`,
      (r) => `rate limit close for key ${r(9999)}`,
    ],
    ERROR: [
      (r) => `timeout talking to postgres after ${3000 + r(5000)}ms`,
      (r) => `payment ${r(99999)} declined: card_expired`,
      () => `rejected comment body: <img src=x onerror="alert(1)">`,
      (r) => `unhandled TypeError in worker ${r(16)}: cannot read "id" of undefined`,
    ],
  };

  let seed = 2026;
  let nextId = 1;

  function random() {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const randomInt = (max) => Math.floor(random() * max);

  function pickLevel() {
    let roll = random();
    for (const [level, weight] of LEVELS) {
      roll -= weight;
      if (roll < 0) return level;
    }
    return 'INFO';
  }

  function create(time) {
    const level = pickLevel();
    const templates = MESSAGES[level];
    return {
      id: nextId++,
      time,
      level,
      service: SERVICES[randomInt(SERVICES.length)],
      message: templates[randomInt(templates.length)](randomInt),
    };
  }

  function initial(count) {
    const start = Date.now() - count * 40;
    return Array.from({ length: count }, (_, i) => create(start + i * 40));
  }

  function stream(onLogs, perSecond = 25) {
    let owed = 0;
    let previous = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      owed = Math.min(owed + ((now - previous) / 1000) * perSecond, perSecond * 5);
      previous = now;
      const count = Math.floor(owed);
      owed -= count;
      if (count) onLogs(Array.from({ length: count }, () => create(Date.now())));
    }, 120);
    return () => clearInterval(timer);
  }

  return { initial, stream };
})();
