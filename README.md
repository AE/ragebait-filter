# Ragebait Filter

Chrome/Brave extension (Manifest V3) that highlights or hides ragebait headlines on YouTube, Reddit and Facebook, and can hide Shorts/Reels. Scoring runs on the user's device; no server, no account.

## Try it locally

0. `npm install` (fills `lib/` with Transformers.js and ONNX Runtime; they are not committed). Or use a release zip, which already includes them.
1. `chrome://extensions` (or `brave://extensions`) → turn on **Developer mode**.
2. **Load unpacked** → select this folder.
3. Open YouTube or Reddit. The first run downloads the interim model (~25 MB) once, so the first page takes a few seconds.
4. After code changes: click reload on the extension card, then refresh the site.

Debugging: "service worker" link on the extension card = background logs. The offscreen document (local model, Nano) appears under "Inspect views".

## How scoring works

1. **Cache** (IndexedDB, 30 days) and your own corrections.
2. **Local model** scores every visible headline into one of six categories; score = probability-weighted base score (positive 0, neutral 10, major news 20, outrage 50, drama 85, gossip 100).
   - Uses `models/ragebait/` if you have trained it, otherwise the zero-shot `Xenova/mobilebert-uncased-mnli` from Hugging Face (weights only; runtime code is bundled in `lib/`).
3. **Borderline headlines** (within ±15 of the tolerance slider) get a second opinion from Gemini Nano (Chrome only) or the user's own API key, if set.

A headline is acted on when its category score is **above** the tolerance slider (default 30).

### Comment labels (guesstimates)

Comments on Reddit, YouTube and Facebook (beta) get a small label when the model leans one way with at least 50% certainty: **Truth**, **Lie**, or **Facetious** (a joke or remark, true or not, that spreads bigotry, hatred or ignorance). Opinions, questions and chatter get no label. These are guesses from a small on-device model, not fact-checks. Rules: `prompts/comment_prompt.txt`. Popup: turn labels off, or hide facetious comments.

The classification rules live in one file, `prompts/system_prompt.txt`, used by Nano, API engines and the labeling script.

## Train your own model ($0)

```bash
pip install -r tools/requirements.txt
python tools/collect_reddit.py --out data/headlines.txt          # or bring your own headlines, one per line
export GROQ_API_KEY=...  GEMINI_API_KEY=...                         # free tiers; one is enough
python tools/label.py --in data/headlines.txt --out data/labels.jsonl   # resumable
# hand-label ~500 headlines into data/test.jsonl: {"title": "...", "category": "gossip"}
python tools/train.py --labels data/labels.jsonl --test data/test.jsonl
```

`train.py` writes `models/ragebait/`; reload the extension and it switches from zero-shot to your model. Compare engines on the same test set at `src/eval/eval.html` (Settings → Open evaluation page).

## Layout

```
manifest.json
prompts/system_prompt.txt     shared rubric
lib/                          Transformers.js + ONNX Runtime, created by `npm install` (bundled in releases, never loaded from a CDN)
scripts/                      vendor.mjs (fills lib/), package.mjs (`npm run package` → dist/ragebait-filter.zip)
src/background.js             cache, cascade, messaging (service worker)
src/offscreen/                hosts local model + Gemini Nano
src/engines/                  rubric, local, nano, api (OpenAI-compatible, Anthropic, Gemini)
src/content/core.js           finds cards, batches, highlight/block, corrections
src/content/adapters/         youtube, reddit, facebook (beta)
src/content/content.css       highlight, block, Shorts/Reels/video rules
src/popup/  src/options/  src/eval/
tools/                        collect, label, train
```

## Known gaps

- Site selectors are written from known markup and checked against mock pages only; verify on the live sites. Facebook is beta.
- The zero-shot model's accuracy is unmeasured; run the eval page on your test set.
- Gemini Nano is unavailable in Brave; the local model covers it.
- Before the Web Store: privacy policy, store listing, and confirm the model download / package size approach against current policy.
