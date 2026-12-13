// Shared content-script engine. Each site adapter calls RB.start(adapter).
// Adapter: { id, cardSelector, titleOf(card), blockMode: 'collapse'|'sibling',
//            rootClasses(settings) -> {className: bool}, redirect(url, settings) -> string|null }
(() => {
  const RB = (globalThis.RB = {});
  const LABEL = { positive: 'Positive', neutral: 'Neutral', major_news: 'Major news', outrage: 'Outrage', drama: 'Drama', gossip: 'Gossip' };
  const BATCH = 16;
  const FLUSH_MS = 250;

  let adapter, settings;
  const info = new WeakMap(); // card -> { title, score, category, source, shown }
  const queue = new Set();
  let flushTimer = null;
  let stats = { seen: 0, scored: 0, flagged: 0, adapterOk: true };
  let io, cio;

  const siteOn = () => settings.enabled && settings.sites[adapter.id];

  RB.start = async (ad) => {
    adapter = ad;
    settings = await rbLoadSettings();
    applyRootClasses();
    checkRedirect();

    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) { io.unobserve(e.target); enqueue(e.target); }
      }
    }, { rootMargin: '1000px 0px' });

    let scanTimer = null;
    const scheduleScan = () => {
      if (scanTimer) return;
      scanTimer = setTimeout(() => { scanTimer = null; scan(); scanComments(); }, 300);
    };
    new MutationObserver(scheduleScan).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    cio = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) { cio.unobserve(e.target); enqueueComment(e.target); }
      }
    }, { rootMargin: '600px 0px' });

    scan();
    scanComments();

    // SPA navigations (YouTube, Facebook, Reddit) don't reload the page.
    let lastUrl = location.href;
    setInterval(() => {
      if (location.href !== lastUrl) { lastUrl = location.href; checkRedirect(); scheduleScan(); }
    }, 400);

    // Self-test: page has loaded content but the adapter found nothing.
    setTimeout(() => {
      if (siteOn() && stats.seen === 0 && document.body && document.body.innerText.length > 2000) stats.adapterOk = false;
    }, 8000);

    chrome.storage.onChanged.addListener(async (changes, area) => {
      if (area !== 'local' || !(changes.settings || changes.overrides)) return;
      settings = await rbLoadSettings();
      applyRootClasses();
      if (changes.overrides) { forgetAll(); scan(); } else reapplyAll();
      reapplyComments(); scanComments();
    });

    chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
      if (msg?.type === 'page-stats') { sendResponse({ site: adapter.id, ...stats }); }
      return false;
    });
  };

  function applyRootClasses() {
    const cls = adapter.rootClasses ? adapter.rootClasses(settings) : {};
    for (const [name, on] of Object.entries(cls)) document.documentElement.classList.toggle(name, !!(on && settings.enabled));
  }

  function checkRedirect() {
    if (!settings.enabled || !adapter.redirect) return;
    const to = adapter.redirect(new URL(location.href), settings);
    if (to && to !== location.href) location.replace(to);
  }

  function cards() {
    if (adapter.findCards) return adapter.findCards();
    const all = [...document.querySelectorAll(adapter.cardSelector)];
    // Keep outermost cards only (some layouts nest card types).
    return all.filter((c) => !c.parentElement?.closest(adapter.cardSelector));
  }

  function scan() {
    if (!siteOn()) return;
    for (const card of cards()) {
      const title = (adapter.titleOf(card) || '').replace(/\s+/g, ' ').trim();
      if (title.length < 8) continue;
      const prev = info.get(card);
      if (prev && prev.title === title) continue;
      // New card, or a recycled element now showing a different item.
      if (prev) clear(card);
      info.set(card, { title });
      stats.seen++;
      io.observe(card);
    }
  }

  function enqueue(card) {
    queue.add(card);
    if (queue.size >= BATCH) flush();
    else if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
  }

  async function flush() {
    clearTimeout(flushTimer); flushTimer = null;
    const batch = [...queue].slice(0, BATCH);
    batch.forEach((c) => queue.delete(c));
    if (queue.size) flushTimer = setTimeout(flush, FLUSH_MS);
    const items = batch.map((c) => [c, info.get(c)]).filter(([, i]) => i && i.score === undefined);
    if (!items.length) return;
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: 'classify', titles: items.map(([, i]) => i.title) });
    } catch { return; } // extension reloaded
    if (!res?.ok) return;
    items.forEach(([card, i], k) => {
      const r = res.results[k];
      if (!r || info.get(card) !== i) return;
      Object.assign(i, r);
      stats.scored++;
      apply(card);
    });
  }

  function flagged(i) { return i && i.score !== undefined && i.score > settings.tolerance; }

  function clear(card) {
    card.classList.remove('rb-flag', 'rb-blocked', 'rb-hidden', 'rb-pos');
    card.querySelectorAll(':scope > .rb-tag, :scope > .rb-placeholder').forEach((n) => n.remove());
    const sib = card.previousElementSibling;
    if (sib && sib.classList.contains('rb-placeholder')) sib.remove();
  }

  function forgetAll() {
    for (const card of cards()) { clear(card); info.delete(card); }
    stats = { seen: 0, scored: 0, flagged: 0, adapterOk: stats.adapterOk };
  }

  function reapplyAll() {
    stats.flagged = 0;
    for (const card of cards()) { if (info.get(card)?.score !== undefined) apply(card); else clear(card); }
  }

  function apply(card) {
    const i = info.get(card);
    clear(card);
    if (!siteOn() || !flagged(i)) return;
    stats.flagged++;
    const conf = typeof i.confidence === 'number' ? ` · ${Math.round(i.confidence * 100)}%` : '';
    const text = `${LABEL[i.category] || i.category}${conf}`;
    // Hover text explains the decision: category score vs the user's tolerance.
    const why = `${LABEL[i.category] || i.category} always counts as ${i.score}; your tolerance is ${settings.tolerance}.` +
      (typeof i.confidence === 'number' ? ` The model was ${Math.round(i.confidence * 100)}% sure of the category.` : '') +
      ` Scored by ${i.source}.`;
    if (settings.action === 'block' && !i.shown) {
      const ph = document.createElement('div');
      ph.className = 'rb-placeholder';
      ph.innerHTML = '<span></span> <button type="button">Show</button>';
      ph.firstChild.textContent = `Hidden: ${text}`;
      ph.title = why;
      ph.querySelector('button').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); i.shown = true; apply(card); });
      if (adapter.blockMode === 'collapse') { card.classList.add('rb-blocked'); card.prepend(ph); }
      else { card.classList.add('rb-hidden'); card.before(ph); }
      return;
    }
    card.classList.add('rb-flag', 'rb-pos');
    const tag = document.createElement('div');
    tag.className = 'rb-tag';
    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'rb-badge';
    badge.textContent = text;
    badge.title = `${why} Click to correct.`;
    badge.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); menu(badge, i); });
    tag.append(badge);
    // Block mode, revealed with Show: offer Hide to put it back.
    if (settings.action === 'block' && i.shown) {
      const hide = document.createElement('button');
      hide.type = 'button';
      hide.className = 'rb-badge rb-hide';
      hide.textContent = 'Hide';
      hide.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); i.shown = false; apply(card); });
      tag.append(hide);
    }
    card.prepend(tag);
  }

  // ---------- comments: Truth / Lie / Facetious guesstimates ----------
  const CLABEL = { truth: 'Truth', lie: 'Lie', facetious: 'Facetious' };
  const cinfo = new WeakMap(); // comment text element -> { text, category, confidence, source, chip, shown }
  const cqueue = new Set();
  let cflushTimer = null;

  const commentsOn = () => siteOn() && settings.comments.enabled && adapter.comments;

  function commentEls() {
    const c = adapter.comments;
    return c.find ? c.find() : [...document.querySelectorAll(c.selector)];
  }

  function scanComments() {
    if (!commentsOn()) return;
    for (const el of commentEls()) {
      const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (text.length < 15) continue; // too short to judge
      const prev = cinfo.get(el);
      if (prev && prev.text === text) continue;
      if (prev) clearComment(el);
      cinfo.set(el, { text });
      cio.observe(el);
    }
  }

  function enqueueComment(el) {
    cqueue.add(el);
    if (cqueue.size >= BATCH) flushComments();
    else if (!cflushTimer) cflushTimer = setTimeout(flushComments, FLUSH_MS);
  }

  async function flushComments() {
    clearTimeout(cflushTimer); cflushTimer = null;
    const batch = [...cqueue].slice(0, BATCH);
    batch.forEach((c) => cqueue.delete(c));
    if (cqueue.size) cflushTimer = setTimeout(flushComments, FLUSH_MS);
    const items = batch.map((el) => [el, cinfo.get(el)]).filter(([, i]) => i && i.category === undefined);
    if (!items.length) return;
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: 'classify-comments', texts: items.map(([, i]) => i.text.slice(0, 400)) });
    } catch { return; }
    if (!res?.ok) return;
    items.forEach(([el, i], k) => {
      const r = res.results[k];
      if (!r || cinfo.get(el) !== i) return;
      Object.assign(i, r);
      applyComment(el);
    });
  }

  function clearComment(el) {
    const i = cinfo.get(el);
    if (i?.chip) { i.chip.remove(); i.chip = null; }
    el.classList.remove('rb-c-hidden');
  }

  function reapplyComments() {
    for (const el of commentEls()) if (cinfo.get(el)?.category !== undefined) applyComment(el); else clearComment(el);
  }

  function applyComment(el) {
    const i = cinfo.get(el);
    clearComment(el);
    if (!commentsOn() || !i || !CLABEL[i.category] || (i.confidence ?? 0) < settings.comments.minConfidence) return;
    const pct = Math.round((i.confidence ?? 0) * 100);
    const hidden = i.category === 'facetious' && settings.comments.hideFacetious && !i.shown;
    const chip = document.createElement('div');
    chip.className = `rb-cchip rb-c-${i.category}`;
    chip.textContent = `${CLABEL[i.category]} · ${pct}%` + (hidden ? ' · hidden' : '');
    chip.title = `Guesstimate by ${i.source === 'local' ? 'the on-device model' : i.source}, not a fact-check. ` +
      `${pct}% sure.` + (i.category === 'facetious' ? ' Facetious = a joke or remark that spreads bigotry, hatred or ignorance.' : '');
    if (i.category === 'facetious' && settings.comments.hideFacetious) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = hidden ? 'Show' : 'Hide';
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); i.shown = hidden; applyComment(el); });
      chip.append(b);
    }
    if (hidden) el.classList.add('rb-c-hidden');
    // If the text is a direct slotted child of a shadow host, the label must use the same slot to render.
    if (el.slot && el.parentElement?.shadowRoot) chip.slot = el.slot;
    el.before(chip);
    i.chip = chip;
  }

  function menu(anchor, i) {
    document.querySelectorAll('.rb-menu').forEach((m) => m.remove());
    const m = document.createElement('div');
    m.className = 'rb-menu';
    for (const [label, category] of [['Not ragebait', 'positive'], ['Ragebait', 'gossip']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', async (e) => {
        e.preventDefault(); e.stopPropagation();
        m.remove();
        await chrome.runtime.sendMessage({ type: 'feedback', title: i.title, category });
      });
      m.append(b);
    }
    anchor.after(m);
    setTimeout(() => document.addEventListener('click', () => m.remove(), { once: true }), 0);
  }
})();
