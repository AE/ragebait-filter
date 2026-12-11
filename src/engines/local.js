// Local classifier, runs in the offscreen document with Transformers.js.
// Uses the trained model in /models/ragebait if present, otherwise a
// ready-made zero-shot model downloaded once from Hugging Face (weights only).

import { env, pipeline } from '../../lib/transformers.min.js';
import { CATEGORIES, applyLexicalPrior } from './rubric.js';

const TRAINED_DIR = 'ragebait';
const ZERO_SHOT_MODEL = 'Xenova/mobilebert-uncased-mnli';

const ZERO_SHOT_LABELS = {
  positive: 'positive or uplifting news',
  neutral: 'neutral factual information',
  major_news: 'about government, elections, war or the economy',
  outrage: 'outrage-provoking and inflammatory',
  drama: 'drama or conflict between ordinary people',
  gossip: 'celebrity gossip, scandal or backlash',
};

// Never load runtime code from a CDN: point ONNX Runtime at the bundled files.
env.backends.onnx.wasm.wasmPaths = {
  mjs: chrome.runtime.getURL('lib/ort-wasm-simd-threaded.asyncify.mjs'),
  wasm: chrome.runtime.getURL('lib/ort-wasm-simd-threaded.asyncify.wasm'),
};
env.backends.onnx.wasm.numThreads = 1; // offscreen docs are not cross-origin isolated
env.localModelPath = chrome.runtime.getURL('models/');

let state = { mode: null, pipe: null, loading: null, error: null };

async function hasTrainedModel() {
  try {
    const r = await fetch(chrome.runtime.getURL(`models/${TRAINED_DIR}/config.json`));
    return r.ok;
  } catch { return false; }
}

async function device() {
  try {
    if (navigator.gpu && (await navigator.gpu.requestAdapter())) return 'webgpu';
  } catch { /* fall through */ }
  return 'wasm';
}

async function load(onProgress) {
  if (state.pipe) return state.pipe;
  if (state.loading) return state.loading;
  state.loading = (async () => {
    const dev = await device();
    const opts = { device: dev, dtype: 'q8', progress_callback: onProgress };
    if (await hasTrainedModel()) {
      env.allowLocalModels = true;
      env.allowRemoteModels = false;
      state.pipe = await pipeline('text-classification', TRAINED_DIR, opts);
      state.mode = 'trained';
    } else {
      env.allowLocalModels = false;
      env.allowRemoteModels = true;
      state.pipe = await pipeline('zero-shot-classification', ZERO_SHOT_MODEL, opts);
      state.mode = 'zero-shot';
    }
    return state.pipe;
  })().catch((e) => {
    state.error = String(e?.message || e);
    state.loading = null;
    throw e;
  });
  return state.loading;
}

export function localStatus() {
  if (state.pipe) return { status: 'ready', mode: state.mode };
  if (state.error) return { status: 'error', error: state.error };
  if (state.loading) return { status: 'loading' };
  return { status: 'idle' };
}

export async function warmUp(onProgress) {
  await load(onProgress);
}

// Returns [{ probs: {category: p} }] in input order.
export async function classifyLocal(titles) {
  const pipe = await load();
  if (state.mode === 'trained') {
    const out = await pipe(titles, { top_k: null });
    const rows = Array.isArray(out[0]) ? out : [out];
    return rows.map((labels) => {
      const probs = {};
      for (const { label, score } of labels) {
        const key = String(label).toLowerCase();
        if (CATEGORIES.includes(key)) probs[key] = score;
      }
      return { probs };
    });
  }
  const labelTexts = CATEGORIES.map((c) => ZERO_SHOT_LABELS[c]);
  const results = [];
  for (const title of titles) {
    const r = await pipe(title, labelTexts, { hypothesis_template: 'This headline is {}.' });
    const probs = {};
    r.labels.forEach((text, k) => {
      const cat = CATEGORIES[labelTexts.indexOf(text)];
      probs[cat] = r.scores[k];
    });
    results.push({ probs: applyLexicalPrior(title, probs) });
  }
  return results;
}
