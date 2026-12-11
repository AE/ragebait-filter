"""Label headlines with free API tiers, using the same prompt as the extension.

Usage:
    export GROQ_API_KEY=...        # https://console.groq.com (free tier)
    export GEMINI_API_KEY=...      # https://aistudio.google.com (free tier), optional
    python tools/label.py --in data/headlines.txt --out data/labels.jsonl

Resumable: already-labeled headlines in the output file are skipped.
Rotates between the configured providers; when one hits its rate limit it
backs off and the next one is tried. Free limits change, so the defaults
here are conservative.
"""
import argparse
import json
import os
import pathlib
import re
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
SYSTEM = (ROOT / "prompts" / "system_prompt.txt").read_text(encoding="utf-8")
CATEGORIES = {"positive", "neutral", "major_news", "outrage", "drama", "gossip"}
BATCH = 20

# All three expose an OpenAI-compatible chat endpoint.
PROVIDERS = [
    {"name": "groq", "env": "GROQ_API_KEY", "url": "https://api.groq.com/openai/v1/chat/completions",
     "model": "openai/gpt-oss-120b", "min_gap": 2.5},
    {"name": "gemini", "env": "GEMINI_API_KEY",
     "url": "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
     "model": "gemini-2.5-flash", "min_gap": 6.0},
    {"name": "openrouter", "env": "OPENROUTER_API_KEY", "url": "https://openrouter.ai/api/v1/chat/completions",
     "model": "openai/gpt-oss-120b:free", "min_gap": 4.0},
]


def call(p: dict, key: str, titles: list[str]) -> list[str | None]:
    user = "\n".join(f"{i}. {t}" for i, t in enumerate(titles))
    body = {"model": p["model"], "temperature": 0.1,
            "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]}
    req = urllib.request.Request(p["url"], data=json.dumps(body).encode(), method="POST",
                                 headers={"content-type": "application/json", "authorization": f"Bearer {key}"})
    with urllib.request.urlopen(req, timeout=120) as r:
        text = json.load(r)["choices"][0]["message"]["content"] or ""
    m = re.search(r"\[.*\]", text, re.S)
    out: list[str | None] = [None] * len(titles)
    if not m:
        return out
    try:
        arr = json.loads(m.group(0))
    except json.JSONDecodeError:
        return out
    for idx, o in enumerate(arr):
        i = o.get("i", idx) if isinstance(o, dict) else idx
        cat = str(o.get("category", "")).strip().lower() if isinstance(o, dict) else ""
        if isinstance(i, int) and 0 <= i < len(titles) and cat in CATEGORIES:
            out[i] = cat
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", default="data/headlines.txt")
    ap.add_argument("--out", default="data/labels.jsonl")
    args = ap.parse_args()

    # Model names change; override with e.g. GEMINI_MODEL=... if a default stops working.
    providers = [dict(p, key=os.environ[p["env"]], next_ok=0.0,
                      model=os.environ.get(p["name"].upper() + "_MODEL", p["model"]))
                 for p in PROVIDERS if os.environ.get(p["env"])]
    if not providers:
        raise SystemExit("Set at least one of GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY")

    titles = [t.strip() for t in pathlib.Path(args.inp).read_text(encoding="utf-8").splitlines() if t.strip()]
    out = pathlib.Path(args.out)
    done: set[str] = set()
    if out.exists():
        for line in out.read_text(encoding="utf-8").splitlines():
            try:
                done.add(json.loads(line)["title"])
            except (json.JSONDecodeError, KeyError):
                pass
    todo = [t for t in titles if t not in done]
    print(f"{len(done)} already labeled, {len(todo)} to go, providers: {[p['name'] for p in providers]}")

    with out.open("a", encoding="utf-8") as f:
        i = 0
        while i < len(todo):
            batch = todo[i:i + BATCH]
            p = min(providers, key=lambda x: x["next_ok"])
            wait = p["next_ok"] - time.time()
            if wait > 0:
                time.sleep(wait)
            try:
                cats = call(p, p["key"], batch)
                p["next_ok"] = time.time() + p["min_gap"]
            except urllib.error.HTTPError as e:
                backoff = 60 if e.code == 429 else 15
                print(f"  {p['name']}: HTTP {e.code}, backing off {backoff}s")
                p["next_ok"] = time.time() + backoff
                continue
            except Exception as e:  # network hiccup
                print(f"  {p['name']}: {e}")
                p["next_ok"] = time.time() + 15
                continue
            for t, c in zip(batch, cats):
                if c:
                    f.write(json.dumps({"title": t, "category": c, "by": p["name"]}) + "\n")
            f.flush()
            i += BATCH
            print(f"{min(i, len(todo))}/{len(todo)} via {p['name']}")


if __name__ == "__main__":
    main()
