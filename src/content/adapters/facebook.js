// Facebook obfuscates class names and changes structure often, so posts are
// found from their "Actions for this post" menu button (the "..." on every
// post) and walking up to the largest element that holds exactly one post.
// The button's label is English-only; other UI languages need their label added.
const ACTIONS = '[aria-label="Actions for this post"]';

const cardOf = new WeakMap(); // actions button -> post element

function postFor(btn) {
  const known = cardOf.get(btn);
  if (known && known.isConnected && known.contains(btn)) return known;
  let el = btn;
  let card = null;
  const maxH = window.innerHeight * 2.5; // a post is rarely taller than this; the feed column is
  while (el.parentElement) {
    const p = el.parentElement;
    if (p === document.body || p.matches('[role="main"], [role="feed"], [role="complementary"], [role="navigation"]')) break;
    if (p.querySelectorAll(ACTIONS).length > 1) break;
    const ph = p.offsetHeight;
    if (ph > maxH) break;
    // Reached a list of posts: parent has several sizable children and is much taller than us.
    if (card && p.childElementCount >= 3 && ph > 1.8 * el.offsetHeight) {
      const big = [...p.children].filter((c) => c.offsetHeight > 150).length;
      if (big >= 2) break;
    }
    card = p;
    el = p;
  }
  // Safety net: never treat a whole column as one post.
  if (!card || card.offsetHeight > maxH || card.querySelector('[role="feed"], [role="navigation"]')) return null;
  cardOf.set(btn, card);
  return card;
}

RB.start({
  id: 'facebook',
  blockMode: 'sibling',
  cardSelector: ACTIONS,
  findCards() {
    const set = new Set();
    for (const btn of document.querySelectorAll(ACTIONS)) {
      const c = postFor(btn);
      if (c) set.add(c);
    }
    return [...set];
  },
  titleOf(card) {
    const parts = [];
    const msg = card.querySelector('[data-ad-rendering-role="story_message"], [data-ad-preview="message"], [data-ad-comet-preview="message"]');
    if (msg?.innerText) parts.push(msg.innerText);
    // Shared-link headline / attachment title.
    const attach = card.querySelector('a[role="link"][target="_blank"] span[dir="auto"], [data-ad-rendering-role="title"]');
    if (attach?.innerText) parts.unshift(attach.innerText);
    if (!parts.length) {
      // Fallback: longest few text blocks, which skips names, timestamps and buttons.
      const texts = [...card.querySelectorAll('div[dir="auto"], span[dir="auto"]')]
        .map((n) => n.innerText?.trim() || '')
        .filter((t) => t.length > 25);
      texts.sort((a, b) => b.length - a.length);
      parts.push(...texts.slice(0, 2));
    }
    return parts.join('. ').slice(0, 220);
  },
  rootClasses: (s) => ({ 'rb-fb-reels': s.shortForm.fbHideReels }),
  // Comments and replies are articles labelled "Comment by …" / "Reply by …" (English UI).
  comments: {
    find() {
      const out = [];
      for (const art of document.querySelectorAll('[role="article"][aria-label^="Comment by"], [role="article"][aria-label^="Reply by"]')) {
        const text = [...art.querySelectorAll('div[dir="auto"]')]
          .find((n) => n.closest('[role="article"]') === art && n.innerText.trim().length > 0);
        if (text) out.push(text);
      }
      return out;
    },
  },
  redirect(url, s) {
    if (!s.shortForm.fbBlockReels) return null;
    return /^\/(reel|reels)\//.test(url.pathname) ? `${url.origin}/` : null;
  },
});
