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
  while (el.parentElement) {
    const p = el.parentElement;
    if (p === document.body || p.matches('[role="main"], [role="feed"], [role="complementary"]')) break;
    if (p.querySelectorAll(ACTIONS).length > 1) break;
    card = p;
    el = p;
  }
  if (card) cardOf.set(btn, card);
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
  redirect(url, s) {
    if (!s.shortForm.fbBlockReels) return null;
    return /^\/(reel|reels)\//.test(url.pathname) ? `${url.origin}/` : null;
  },
});
