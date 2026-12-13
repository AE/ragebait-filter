RB.start({
  id: 'youtube',
  blockMode: 'collapse',
  cardSelector: [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-playlist-video-renderer',
    'yt-lockup-view-model',
  ].join(','),
  titleOf(card) {
    // Try in priority order (a selector list would return whichever comes first in the page).
    for (const sel of ['#video-title', 'a#video-title-link', 'h3 a', '[class*="lockup-metadata"] a span', 'h3']) {
      const el = card.querySelector(sel);
      const text = (el?.getAttribute('title') || el?.textContent || '').trim();
      if (text) return text;
    }
    return '';
  },
  rootClasses: (s) => ({ 'rb-yt-shorts': s.shortForm.ytHideShorts }),
  comments: { selector: 'ytd-comment-view-model #content-text, ytd-comment-renderer #content-text' },
  redirect(url, s) {
    if (!s.shortForm.ytRedirectShorts) return null;
    const m = url.pathname.match(/^\/shorts\/([\w-]+)/);
    return m ? `${url.origin}/watch?v=${m[1]}` : null;
  },
});
