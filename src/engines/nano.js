// Gemini Nano through Chrome's built-in Prompt API (LanguageModel).
// Not available in Brave or other browsers that strip Google's on-device AI.

import { systemPrompt, numberedList, parseCategoryReply, probsFromCategory, REPLY_SCHEMA } from './rubric.js';

const IO = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

let base = null;

export async function nanoAvailability() {
  if (typeof LanguageModel === 'undefined') return 'unsupported';
  try {
    return await LanguageModel.availability(IO); // available | downloadable | downloading | unavailable
  } catch {
    return 'unavailable';
  }
}

async function baseSession() {
  if (base) return base;
  const prompt = await systemPrompt();
  base = await LanguageModel.create({
    ...IO,
    topK: 1,
    temperature: 0.1,
    initialPrompts: [{ role: 'system', content: prompt }],
  });
  return base;
}

export async function classifyNano(titles) {
  if ((await nanoAvailability()) !== 'available') throw new Error('nano-not-ready');
  const session = await (await baseSession()).clone();
  try {
    const text = await session.prompt(numberedList(titles), { responseConstraint: REPLY_SCHEMA });
    const cats = parseCategoryReply(text, titles.length);
    return cats.map((c) => (c ? { probs: probsFromCategory(c) } : null));
  } finally {
    session.destroy();
  }
}
