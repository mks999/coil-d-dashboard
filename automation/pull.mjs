#!/usr/bin/env node
// Pull dashboard data from PostEditMe with the shared rate-limit-safe routine (pem-pull.js).
// Usage: PEM_EMAIL=... PEM_PASSWORD=... node pull.mjs [out.json]
// Exit codes: 0 ok, 2 rate limited (try the next scheduled run; do not retry now), 1 other error.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { workspaces } from './posteditme.mjs';
const require = createRequire(import.meta.url);
const { pemPull } = require('./pem-pull.js');

const BASE = (process.env.PEM_BASE_URL || 'https://posteditme.revanai.in').replace(/\/+$/, '');
const OUT = process.argv[2] || 'pem-live.json';
const jar = new Map();

async function request(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const res = await fetch(BASE + path, { method, headers, body: body && JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(30000) });
  for (const c of res.headers.getSetCookie?.() || []) {
    const [pair] = c.split(';'); const i = pair.indexOf('=');
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  const h = {}; res.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, body: data, headers: h };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

try {
  const { PEM_EMAIL: email, PEM_PASSWORD: password } = process.env;
  if (!email || !password) throw new Error('Set PEM_EMAIL and PEM_PASSWORD.');
  const login = await request('/api/auth/login', { method: 'POST', body: { email, password } });
  if (login.status === 429) { console.error(`Rate limited at login; retry after ${login.headers['retry-after']} s`); process.exit(2); }
  if (login.status !== 200) throw new Error(`Login failed: ${login.status} ${login.body?.error || ''}`);

  // Allow time for the sheet read, build and commit within the ten-minute job.
  const deadline = Date.now() + 8 * 60000;
  const data = await pemPull({
    get: path => {
      if (Date.now() > deadline) throw Error('PostEditMe refresh time budget reached');
      return request(path);
    },
    sleep, gapMs: 600, consortiumKeys: Object.keys(workspaces), log: m => console.log(m),
  });
  writeFileSync(OUT, JSON.stringify(data));
  console.log(`Wrote ${OUT}: ${data.requests} requests used, ${data.budgetLeft} left in this 15-minute window`);
  await request('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
} catch (e) {
  console.error(e.message);
  process.exit(/rate limited|requests left/i.test(e.message) ? 2 : 1);
}
