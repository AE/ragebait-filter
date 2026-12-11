import { CATEGORIES, BASE_SCORE } from '../engines/rubric.js';

const $ = (s) => document.querySelector(s);

function parse(text) {
  const rows = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('{')) {
      try { const o = JSON.parse(line); if (CATEGORIES.includes(o.category)) rows.push({ title: o.title, category: o.category }); } catch { /* skip */ }
      continue;
    }
    const [cat, ...rest] = line.split('\t');
    if (CATEGORIES.includes(cat.trim()) && rest.length) rows.push({ title: rest.join('\t'), category: cat.trim() });
  }
  return rows;
}

$('#run').addEventListener('click', async () => {
  const rows = parse($('#data').value);
  const tol = Number($('#tol').value);
  if (!rows.length) { $('#out').textContent = 'No valid rows.'; return; }
  $('#out').textContent = `Running ${rows.length} headlines…`;
  const t0 = performance.now();
  const preds = [];
  for (let i = 0; i < rows.length; i += 20) {
    const res = await chrome.runtime.sendMessage({ type: 'eval', engine: $('#engine').value, titles: rows.slice(i, i + 20).map((r) => r.title) });
    if (!res?.ok) { $('#out').textContent = `Error: ${res?.error}`; return; }
    preds.push(...res.results);
    $('#out').textContent = `Running… ${preds.length}/${rows.length}`;
  }
  const ms = performance.now() - t0;

  let correct = 0, fp = 0, safe = 0, fn = 0, bait = 0, failed = 0;
  const per = Object.fromEntries(CATEGORIES.map((c) => [c, { n: 0, ok: 0 }]));
  const misses = [];
  rows.forEach((r, i) => {
    const p = preds[i];
    per[r.category].n++;
    if (!p) { failed++; return; }
    if (p.category === r.category) { correct++; per[r.category].ok++; } else misses.push(`${r.category} -> ${p.category} (${p.score})  ${r.title}`);
    const truthFlag = BASE_SCORE[r.category] > tol;
    const predFlag = p.score > tol;
    if (!truthFlag) { safe++; if (predFlag) fp++; } else { bait++; if (!predFlag) fn++; }
  });

  const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
  $('#out').textContent = [
    `Headlines: ${rows.length}   failed: ${failed}   time: ${(ms / 1000).toFixed(1)}s (${(ms / rows.length).toFixed(0)} ms each)`,
    `Category accuracy: ${pct(correct, rows.length)}`,
    `At tolerance ${tol}: wrongly filtered ${fp}/${safe} (${pct(fp, safe)})   missed ragebait ${fn}/${bait} (${pct(fn, bait)})`,
    '',
    'Per category:',
    ...CATEGORIES.map((c) => `  ${c.padEnd(11)} ${pct(per[c].ok, per[c].n).padStart(7)}  (${per[c].n})`),
    '',
    'Misclassified (truth -> predicted):',
    ...misses.slice(0, 200),
  ].join('\n');
});
