RB.start({
  id: 'reddit',
  blockMode: 'sibling',
  // New Reddit uses <shreddit-post>; old.reddit uses div.thing.link
  cardSelector: 'shreddit-post, div.thing.link',
  titleOf(card) {
    return card.getAttribute('post-title') ||
      card.querySelector('a.title, [slot="title"], a[id^="post-title"]')?.textContent || '';
  },
  rootClasses: (s) => ({ 'rb-rd-video': s.shortForm.rdHideVideo }),
  redirect: null,
  // Comment text elements: new Reddit, then old.reddit.
  comments: { selector: 'div[slot="comment"][id$="-comment-rtjson-content"], .thing.comment > .entry .usertext-body > .md' },
});
