"""Collect post titles from public Reddit listings into headlines.txt.

Usage:
    python tools/collect_reddit.py --out data/headlines.txt

Uses Reddit's public JSON listings (no key). Be polite: it sleeps between
requests. Add or remove subreddits below to balance the categories.
"""
import argparse
import json
import pathlib
import time
import urllib.request

SUBREDDITS = [
    # likely gossip / drama
    "Fauxmoi", "popculturechat", "entertainment", "PublicFreakout", "iamatotalpieceofshit",
    "AmItheAsshole", "TikTokCringe", "LivestreamFail",
    # likely news / politics / outrage
    "news", "worldnews", "politics", "economics", "Conservative", "inthenews",
    # likely neutral
    "technology", "science", "business", "programming", "personalfinance",
    # likely positive
    "UpliftingNews", "MadeMeSmile", "HumansBeingBros", "wholesomememes",
]


def fetch(sub: str, period: str, after: str | None) -> dict:
    url = f"https://www.reddit.com/r/{sub}/top.json?t={period}&limit=100"
    if after:
        url += f"&after={after}"
    req = urllib.request.Request(url, headers={"User-Agent": "ragebait-filter-dataset/0.1"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/headlines.txt")
    ap.add_argument("--per-sub", type=int, default=600)
    args = ap.parse_args()

    out = pathlib.Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    seen: set[str] = set(out.read_text(encoding="utf-8").splitlines()) if out.exists() else set()

    with out.open("a", encoding="utf-8") as f:
        for sub in SUBREDDITS:
            got = 0
            for period in ("year", "month"):
                after = None
                while got < args.per_sub:
                    try:
                        data = fetch(sub, period, after)
                    except Exception as e:  # rate limit or private sub
                        print(f"  {sub}: {e}; moving on")
                        break
                    children = data["data"]["children"]
                    for c in children:
                        title = " ".join(c["data"]["title"].split())
                        if len(title) >= 12 and title not in seen:
                            seen.add(title)
                            f.write(title + "\n")
                            got += 1
                    after = data["data"].get("after")
                    time.sleep(2)
                    if not after:
                        break
            print(f"{sub}: {got}")


if __name__ == "__main__":
    main()
