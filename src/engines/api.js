// Optional engines that use the user's own API key. Calls go straight from the
// extension to the provider; nothing passes through any server of ours.

import { systemPrompt, numberedList, parseCategoryReply, probsFromCategory, categoriesFor } from './rubric.js';

export const PRESETS = {
  groq: { kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b' },
  openrouter: { kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: '' },
  openai: { kind: 'openai', baseUrl: 'https://api.openai.com/v1', model: '' },
  custom: { kind: 'openai', baseUrl: '', model: '' },
  anthropic: { kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: '' },
  gemini: { kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: '' },
};

export function apiOrigin(cfg) {
  try { return new URL(cfg.baseUrl).origin + '/*'; } catch { return null; }
}

async function post(url, headers, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`api-${res.status}`);
  return res.json();
}

// cfg: { kind, baseUrl, model, key }
export async function classifyApi(cfg, titles, kind = 'headline') {
  if (!cfg?.key || !cfg?.baseUrl || !cfg?.model) throw new Error('api-not-configured');
  const sys = await systemPrompt(kind);
  const user = numberedList(titles);
  const base = cfg.baseUrl.replace(/\/+$/, '');
  let text = '';

  if (cfg.kind === 'anthropic') {
    const j = await post(`${base}/messages`, {
      'x-api-key': cfg.key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    }, { model: cfg.model, max_tokens: 1024, system: sys, messages: [{ role: 'user', content: user }] });
    text = (j.content || []).map((b) => b.text || '').join('');
  } else if (cfg.kind === 'gemini') {
    const j = await post(`${base}/models/${encodeURIComponent(cfg.model)}:generateContent`,
      { 'x-goog-api-key': cfg.key },
      {
        systemInstruction: { parts: [{ text: sys }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
      });
    text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  } else {
    const j = await post(`${base}/chat/completions`, { authorization: `Bearer ${cfg.key}` }, {
      model: cfg.model,
      temperature: 0.1,
      messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
    });
    text = j.choices?.[0]?.message?.content || '';
  }

  return parseCategoryReply(text, titles.length, categoriesFor(kind)).map((c) => (c ? { probs: probsFromCategory(c) } : null));
}
