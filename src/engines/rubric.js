// Categories, base scores and scoring helpers shared by every engine.

export const CATEGORIES = ['positive', 'neutral', 'major_news', 'outrage', 'drama', 'gossip'];

export const BASE_SCORE = {
  positive: 0,
  neutral: 10,
  major_news: 20,
  outrage: 50,
  drama: 85,
  gossip: 100,
};

export const LABEL = {
  positive: 'Positive',
  neutral: 'Neutral',
  major_news: 'Major news',
  outrage: 'Outrage',
  drama: 'Drama',
  gossip: 'Gossip',
};

// probs: { category: probability }. The most likely category decides the score,
// so the badge label and the filter decision always agree (a "Positive" item
// can never be filtered). confidence = that category's share of the probability.
export function scoreFromProbs(probs) {
  let weight = 0, best = 'neutral', bestP = -1;
  for (const c of CATEGORIES) {
    const p = Number(probs[c] || 0);
    weight += p;
    if (p > bestP) { bestP = p; best = c; }
  }
  const confidence = weight > 0 ? bestP / weight : 0;
  return { score: BASE_SCORE[best], category: best, confidence: Math.round(confidence * 100) / 100 };
}

// Below this confidence the cascade asks Nano / the user's API for a second opinion.
export const MIN_CONFIDENCE = 0.6;

export function probsFromCategory(category) {
  const c = CATEGORIES.includes(category) || COMMENT_CATEGORIES.includes(category) ? category : 'neutral';
  return { [c]: 1 };
}

// Stopgap for the zero-shot model, which misses tabloid wording. Words in a
// headline multiply its category's probability; the trained model doesn't use this.
const CUES = {
  gossip: /\b(backlash|apolog\w*|slam(s|med)?|claps? back|feud\w*|divorc\w*|break ?up|dating|engaged|pregnan\w*|spotted|shades?|cheat\w*|outfit|red carpet|fans (react|slam)\w*|influencer|tiktoker|youtuber|kardashian|hilton|ex[- ]?(wife|husband|boyfriend|girlfriend)|nanny|responds to (critics|haters|backlash))\b/i,
  drama: /\b(karen|freak ?out|meltdown|confront\w*|caught on (camera|video)|aita|entitled|road rage|viral video|called out|exposed)\b/i,
  outrage: /\b(destroy\w*|eviscerat\w*|humiliat\w*|owned|you won'?t believe|furious|disgusting|outrage\w*|woke|libs?|triggered|shameful)\b/i,
};
export function applyLexicalPrior(title, probs) {
  const out = { ...probs };
  let hit = false;
  for (const [cat, re] of Object.entries(CUES)) {
    const n = (String(title).match(new RegExp(re.source, 'gi')) || []).length;
    if (n) { out[cat] = (out[cat] || 0) * (1 + 3 * Math.min(n, 3)) + 0.25 * n; hit = true; }
  }
  if (!hit) return out;
  const sum = Object.values(out).reduce((a, b) => a + b, 0);
  for (const k in out) out[k] /= sum;
  return out;
}

// Should the cascade ask a stronger engine about this score?
// Borderline = the model is unsure, or the score sits right at the slider.
export function inGrayZone(score, slider, width, confidence = 1) {
  return confidence < MIN_CONFIDENCE || Math.abs(score - slider) <= width / 2;
}

// ---------- comments ----------
// Guesstimates only: 'other' (opinion, question, chatter) gets no label.
export const COMMENT_CATEGORIES = ['other', 'truth', 'lie', 'facetious'];
export const COMMENT_LABEL = { truth: 'Truth', lie: 'Lie', facetious: 'Facetious' };

export function categoriesFor(kind) {
  return kind === 'comment' ? COMMENT_CATEGORIES : CATEGORIES;
}

// Most likely category and its share of the probability.
export function topCategory(probs, cats) {
  let best = cats[0], bestP = -1, sum = 0;
  for (const c of cats) {
    const p = Number(probs[c] || 0);
    sum += p;
    if (p > bestP) { bestP = p; best = c; }
  }
  return { category: best, confidence: sum > 0 ? Math.round((bestP / sum) * 100) / 100 : 0 };
}

// Parse an LLM reply that should be [{"i":0,"category":"..."}].
export function parseCategoryReply(text, n, cats = CATEGORIES) {
  const out = new Array(n).fill(null);
  if (!text) return out;
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end <= start) return out;
  let arr;
  try { arr = JSON.parse(text.slice(start, end + 1)); } catch { return out; }
  if (!Array.isArray(arr)) return out;
  arr.forEach((o, idx) => {
    const i = Number.isInteger(o?.i) ? o.i : idx;
    const cat = String(o?.category || '').toLowerCase().trim();
    if (i >= 0 && i < n && cats.includes(cat)) out[i] = cat;
  });
  return out;
}

export function numberedList(titles) {
  return titles.map((t, i) => `${i}. ${t}`).join('\n');
}

export function replySchema(cats = CATEGORIES) {
  return {
    type: 'array',
    items: {
      type: 'object',
      properties: { i: { type: 'integer' }, category: { type: 'string', enum: cats } },
      required: ['i', 'category'],
    },
  };
}
export const REPLY_SCHEMA = replySchema(CATEGORIES);

const PROMPT_FILES = { headline: 'prompts/system_prompt.txt', comment: 'prompts/comment_prompt.txt' };
const promptCache = {};
export async function systemPrompt(kind = 'headline') {
  if (promptCache[kind]) return promptCache[kind];
  const res = await fetch(chrome.runtime.getURL(PROMPT_FILES[kind] || PROMPT_FILES.headline));
  promptCache[kind] = await res.text();
  return promptCache[kind];
}
