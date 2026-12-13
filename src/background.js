// Service worker: cache, cascade (local -> Nano / API for borderline titles), messaging.

import './defaults.js';
import { scoreFromProbs, inGrayZone, BASE_SCORE, topCategory, COMMENT_CATEGORIES, MIN_CONFIDENCE } from './engines/rubric.js';
import { classifyApi } from './engines/api.js';

const CACHE_DAYS = 30;
const CACHE_VERSION = 'v2:'; // bump when scoring changes so old scores are ignored
const LOCAL_BATCH = 16;
const LLM_BATCH = 10;

// ---------- settings ----------
let settingsPromise = null;
function settings() {
  if (!settingsPromise) settingsPromise = globalThis.rbLoadSettings();
  return settingsPromise;
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) settingsPromise = null;
});

// ---------- hashing ----------
export function normalize(title) {
  return String(title).replace(/\s+/g, ' ').trim().toLowerCase();
}
async function hash(title) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(normalize(title)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- IndexedDB cache ----------
let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('ragebait', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('scores');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}
async function cacheGetMany(keys) {
  const d = await db();
  return new Promise((resolve) => {
    const tx = d.transaction('scores', 'readonly');
    const store = tx.objectStore('scores');
    const out = new Array(keys.length).fill(null);
    keys.forEach((k, i) => {
      const r = store.get(CACHE_VERSION + k);
      r.onsuccess = () => {
        const v = r.result;
        if (v && Date.now() - v.t < CACHE_DAYS * 864e5) out[i] = v;
      };
    });
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => resolve(out);
  });
}
async function cachePutMany(entries) {
  if (!entries.length) return;
  const d = await db();
  const tx = d.transaction('scores', 'readwrite');
  const store = tx.objectStore('scores');
  for (const [k, v] of entries) store.put(v, CACHE_VERSION + k);
}
async function cacheClear() {
  const d = await db();
  d.transaction('scores', 'readwrite').objectStore('scores').clear();
}

// ---------- offscreen document ----------
let creating = null;
async function ensureOffscreen() {
  const url = chrome.runtime.getURL('src/offscreen/offscreen.html');
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (existing.length) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url,
      reasons: ['WORKERS'],
      justification: 'Run the on-device headline classifier (WebAssembly/WebGPU) and Gemini Nano.',
    }).finally(() => { creating = null; });
  }
  await creating;
}
async function offscreen(type, payload = {}) {
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', type, ...payload });
  if (!res?.ok) throw new Error(res?.error || 'offscreen-failed');
  return res;
}

// ---------- engines ----------
async function nanoReady() {
  try { return (await offscreen('status')).nano === 'available'; } catch { return false; }
}
function apiConfigured(s) {
  const a = s.engines.api;
  return a.provider !== 'none' && a.key && a.baseUrl && a.model;
}
async function escalationEngine(s) {
  if (s.engines.useNano && (await nanoReady())) return 'nano';
  if (apiConfigured(s)) return 'api';
  return null;
}
async function runEngine(engine, titles, s, kind = 'headline') {
  const batch = engine === 'local' ? LOCAL_BATCH : LLM_BATCH;
  const out = [];
  for (let i = 0; i < titles.length; i += batch) {
    const chunk = titles.slice(i, i + batch);
    let res;
    if (engine === 'api') res = await classifyApi(s.engines.api, chunk, kind);
    else res = (await offscreen(engine, { titles: chunk, kind })).results;
    out.push(...res);
  }
  return out;
}

// ---------- classify ----------
// Returns [{ score, category, source }] in input order.
async function classify(titles) {
  const s = await settings();
  const keys = await Promise.all(titles.map(hash));
  const { overrides = {} } = await chrome.storage.local.get('overrides');
  const results = new Array(titles.length).fill(null);
  const cached = await cacheGetMany(keys);

  const needLocal = [];
  titles.forEach((_, i) => {
    const o = overrides[keys[i]];
    if (o) results[i] = { score: BASE_SCORE[o], category: o, source: 'you' };
    else if (cached[i]) results[i] = { score: cached[i].s, category: cached[i].c, confidence: cached[i].p, source: cached[i].src, escalated: cached[i].e };
    else needLocal.push(i);
  });

  const writes = [];
  if (needLocal.length) {
    try {
      const local = await runEngine('local', needLocal.map((i) => titles[i]), s);
      needLocal.forEach((i, k) => {
        const { score, category, confidence } = scoreFromProbs(local[k]?.probs || {});
        results[i] = { score, category, confidence, source: 'local', escalated: false };
      });
    } catch (e) {
      console.warn('[ragebait] local model failed', e);
    }
  }

  // Borderline titles get a second opinion from Nano or the user's API.
  const gray = results
    .map((r, i) => (r && r.source === 'local' && !r.escalated && inGrayZone(r.score, s.tolerance, s.engines.grayWidth, r.confidence) ? i : -1))
    .filter((i) => i >= 0);
  if (gray.length) {
    const engine = await escalationEngine(s);
    if (engine) {
      try {
        const res = await runEngine(engine, gray.map((i) => titles[i]), s);
        gray.forEach((i, k) => {
          if (!res[k]) return;
          const { score, category, confidence } = scoreFromProbs(res[k].probs);
          results[i] = { score, category, confidence, source: engine, escalated: true };
        });
      } catch (e) {
        console.warn('[ragebait] escalation failed', e);
      }
    }
  }

  results.forEach((r, i) => {
    if (r && r.source !== 'you' && (needLocal.includes(i) || gray.includes(i))) {
      writes.push([keys[i], { s: r.score, c: r.category, p: r.confidence, src: r.source, e: !!r.escalated, t: Date.now() }]);
    }
  });
  cachePutMany(writes).catch(() => {});
  return results;
}

// ---------- comments ----------
// Guesstimate labels for comments: truth / lie / facetious / other.
// Returns [{ category, confidence, source }] in input order.
async function classifyComments(texts) {
  const s = await settings();
  const keys = await Promise.all(texts.map((t) => hash('comment|' + t)));
  const cached = await cacheGetMany(keys);
  const results = cached.map((c) => (c ? { category: c.c, confidence: c.p, source: c.src, escalated: c.e } : null));
  const need = results.map((r, i) => (r ? -1 : i)).filter((i) => i >= 0);
  const fresh = new Set();

  if (need.length) {
    try {
      const local = await runEngine('local', need.map((i) => texts[i]), s, 'comment');
      need.forEach((i, k) => {
        results[i] = { ...topCategory(local[k]?.probs || {}, COMMENT_CATEGORIES), source: 'local', escalated: false };
        fresh.add(i);
      });
    } catch (e) {
      console.warn('[ragebait] comment model failed', e);
    }
  }

  // Unsure guesses that would show a label get a second opinion if available.
  const unsure = results
    .map((r, i) => (r && r.source === 'local' && !r.escalated && r.category !== 'other' && r.confidence < MIN_CONFIDENCE ? i : -1))
    .filter((i) => i >= 0);
  if (unsure.length) {
    const engine = await escalationEngine(s);
    if (engine) {
      try {
        const res = await runEngine(engine, unsure.map((i) => texts[i]), s, 'comment');
        unsure.forEach((i, k) => {
          if (!res[k]) return;
          results[i] = { ...topCategory(res[k].probs, COMMENT_CATEGORIES), source: engine, escalated: true };
          fresh.add(i);
        });
      } catch (e) {
        console.warn('[ragebait] comment escalation failed', e);
      }
    }
  }

  cachePutMany([...fresh].map((i) => [keys[i], { c: results[i].category, p: results[i].confidence, src: results[i].source, e: !!results[i].escalated, t: Date.now() }])).catch(() => {});
  return results;
}

// ---------- messages ----------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target === 'offscreen' || msg?.target === 'ui') return false;
  (async () => {
    switch (msg?.type) {
      case 'classify': return { ok: true, results: await classify(msg.titles || []) };
      case 'classify-comments': return { ok: true, results: await classifyComments(msg.texts || []) };
      case 'feedback': {
        const k = await hash(msg.title);
        const { overrides = {} } = await chrome.storage.local.get('overrides');
        overrides[k] = msg.category;
        const { overrideTitles = {} } = await chrome.storage.local.get('overrideTitles');
        overrideTitles[k] = { title: msg.title, category: msg.category, t: Date.now() };
        await chrome.storage.local.set({ overrides, overrideTitles });
        return { ok: true };
      }
      case 'status': {
        const s = await settings();
        let local = { status: 'idle' }, nano = 'unsupported';
        try { const r = await offscreen('status'); local = r.local; nano = r.nano; } catch { /* ignore */ }
        return { ok: true, local, nano, api: !!apiConfigured(s) };
      }
      case 'warmup': await offscreen('warmup'); return { ok: true };
      case 'clear-cache': await cacheClear(); return { ok: true };
      case 'eval': {
        const s = await settings();
        const res = await runEngine(msg.engine, msg.titles, s);
        return { ok: true, results: res.map((r) => (r ? scoreFromProbs(r.probs) : null)) };
      }
      default: return { ok: false, error: 'unknown' };
    }
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true;
});

chrome.runtime.onInstalled.addListener(async () => {
  const { settings: stored } = await chrome.storage.local.get('settings');
  if (!stored) await chrome.storage.local.set({ settings: globalThis.RB_DEFAULTS });
  // Start fetching the model right away so the first page is fast. No setup needed from the user.
  offscreen('warmup').catch(() => {});
});
chrome.runtime.onStartup.addListener(() => { offscreen('warmup').catch(() => {}); });
