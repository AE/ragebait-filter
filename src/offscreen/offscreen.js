// Offscreen document: hosts the local model and Gemini Nano, which need a
// document context (WASM/WebGPU, Prompt API). The service worker talks to it.

import { classifyLocal, localStatus, warmUp } from '../engines/local.js';
import { classifyNano, nanoAvailability } from '../engines/nano.js';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return false;
  (async () => {
    switch (msg.type) {
      case 'local': return { ok: true, results: await classifyLocal(msg.titles, msg.kind) };
      case 'nano': return { ok: true, results: await classifyNano(msg.titles, msg.kind) };
      case 'status': return { ok: true, local: localStatus(), nano: await nanoAvailability() };
      case 'warmup':
        warmUp((p) => {
          if (p?.status === 'progress' && typeof p.progress === 'number') {
            chrome.runtime.sendMessage({ target: 'ui', type: 'model-progress', file: p.file, progress: p.progress }).catch(() => {});
          }
        }).catch(() => {});
        return { ok: true };
      default: return { ok: false, error: 'unknown' };
    }
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  return true;
});
