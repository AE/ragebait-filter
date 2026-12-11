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
});
