// Best effort: Facebook obfuscates class names, so this relies on roles,
// ARIA and data attributes. Expect to update these selectors over time.
RB.start({
  id: 'facebook',
  blockMode: 'sibling',
  cardSelector: 'div[aria-posinset], [role="feed"] [role="article"]',
  titleOf(card) {
    const msg = card.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]');
    let text = msg?.innerText || '';
    // Shared-link headline, if any.
    const link = card.querySelector('a[role="link"][target="_blank"] span[dir="auto"]');
    if (link?.innerText) text = `${link.innerText}. ${text}`;
    if (!text) {
      text = [...card.querySelectorAll('div[dir="auto"]')].map((n) => n.innerText).join(' ');
    }
    return text.slice(0, 200);
  },
  rootClasses: (s) => ({ 'rb-fb-reels': s.shortForm.fbHideReels }),
  redirect(url, s) {
    if (!s.shortForm.fbBlockReels) return null;
    return /^\/(reel|reels)\//.test(url.pathname) ? `${url.origin}/` : null;
  },
});
