// Local classifier, runs in the offscreen document with Transformers.js.
// Uses the trained model in /models/ragebait if present, otherwise a
// ready-made zero-shot model downloaded once from Hugging Face (weights only).

import { env, pipeline } from '../../lib/transformers.min.js';
import { CATEGORIES, COMMENT_CATEGORIES, applyLexicalPrior } from './rubric.js';

const TRAINED_DIR = 'ragebait';
const ZERO_SHOT_MODEL = 'Xenova/mobilebert-uncased-mnli';

// Comment labels (guesstimates). Hypothesis: "This comment is {}."
const COMMENT_ZERO_SHOT_LABELS = {
  other: 'a personal opinion, question or reaction',
  truth: 'a true statement of fact',
  lie: 'a false or misleading claim',
  facetious: 'a joke that promotes racism, bigotry, hatred or ignorance',
};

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

// Local files (trained model) are tried first, then Hugging Face (zero-shot model).
env.allowLocalModels = true;
env.allowRemoteModels = true;

// Headlines use the trained model if present, otherwise zero-shot.
// Comments always use zero-shot (the trained model only knows headline categories).
let state = { mode: null, pipe: null, loading: null, error: null };
let zs = { pipe: null, loading: null };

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

async function loadZeroShot(onProgress) {
  if (zs.pipe) return zs.pipe;
  if (!zs.loading) {
    zs.loading = (async () => {
      zs.pipe = await pipeline('zero-shot-classification', ZERO_SHOT_MODEL, { device: await device(), dtype: 'q8', progress_callback: onProgress });
      return zs.pipe;
    })().catch((e) => { zs.loading = null; throw e; });
  }
  return zs.loading;
}

async function load(onProgress) {
  if (state.pipe) return state.pipe;
  if (state.loading) return state.loading;
  state.loading = (async () => {
    if (await hasTrainedModel()) {
      state.pipe = await pipeline('text-classification', TRAINED_DIR, { device: await device(), dtype: 'q8', progress_callback: onProgress });
      state.mode = 'trained';
    } else {
      state.pipe = await loadZeroShot(onProgress);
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

async function zeroShot(pipe, texts, cats, labels, template) {
  const labelTexts = cats.map((c) => labels[c]);
  const results = [];
  for (const text of texts) {
    const r = await pipe(text, labelTexts, { hypothesis_template: template });
    const probs = {};
    r.labels.forEach((t, k) => { probs[cats[labelTexts.indexOf(t)]] = r.scores[k]; });
    results.push(probs);
  }
  return results;
}

// Returns [{ probs: {category: p} }] in input order.
export async function classifyLocal(titles, kind = 'headline') {
  if (kind === 'comment') {
    const pipe = await loadZeroShot();
    const probs = await zeroShot(pipe, titles.map((t) => t.slice(0, 400)), COMMENT_CATEGORIES, COMMENT_ZERO_SHOT_LABELS, 'This comment is {}.');
    return probs.map((p) => ({ probs: p }));
  }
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
  const probs = await zeroShot(pipe, titles, CATEGORIES, ZERO_SHOT_LABELS, 'This headline is {}.');
  return probs.map((p, i) => ({ probs: applyLexicalPrior(titles[i], p) }));
}
