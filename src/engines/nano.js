// Gemini Nano through Chrome's built-in Prompt API (LanguageModel).
// Not available in Brave or other browsers that strip Google's on-device AI.

import { systemPrompt, numberedList, parseCategoryReply, probsFromCategory, replySchema, categoriesFor } from './rubric.js';

const IO = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

const bases = {}; // kind -> session

export async function nanoAvailability() {
  if (typeof LanguageModel === 'undefined') return 'unsupported';
  try {
    return await LanguageModel.availability(IO); // available | downloadable | downloading | unavailable
  } catch {
    return 'unavailable';
  }
}

async function baseSession(kind) {
  if (bases[kind]) return bases[kind];
  const prompt = await systemPrompt(kind);
  bases[kind] = await LanguageModel.create({
    ...IO,
    topK: 1,
    temperature: 0.1,
    initialPrompts: [{ role: 'system', content: prompt }],
  });
  return bases[kind];
}

export async function classifyNano(titles, kind = 'headline') {
  if ((await nanoAvailability()) !== 'available') throw new Error('nano-not-ready');
  const session = await (await baseSession(kind)).clone();
  const allowed = categoriesFor(kind);
  try {
    const text = await session.prompt(numberedList(titles), { responseConstraint: replySchema(allowed) });
    const cats = parseCategoryReply(text, titles.length, allowed);
    return cats.map((c) => (c ? { probs: probsFromCategory(c) } : null));
  } finally {
    session.destroy();
  }
}
