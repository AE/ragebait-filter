// Default settings. Plain script so content scripts and modules can both load it.
globalThis.RB_DEFAULTS = {
  enabled: true,
  action: 'highlight', // 'highlight' | 'block'
  tolerance: 30, // act on headlines scoring above this (0-100)
  sites: { youtube: true, reddit: true, facebook: true },
  shortForm: {
    ytHideShorts: false,
    ytRedirectShorts: false,
    fbHideReels: false,
    fbBlockReels: false,
    rdHideVideo: false,
  },
  comments: {
    enabled: true, // label comments Truth / Lie / Facetious (guesstimates)
    hideFacetious: false,
    minConfidence: 0.5, // below this, no label
  },
  engines: {
    useNano: true,
    grayWidth: 15,
    api: { provider: 'none', kind: 'openai', baseUrl: '', model: '', key: '' },
  },
};

globalThis.rbMergeSettings = function (stored) {
  const d = globalThis.RB_DEFAULTS;
  const s = stored || {};
  return {
    ...d,
    ...s,
    sites: { ...d.sites, ...(s.sites || {}) },
    shortForm: { ...d.shortForm, ...(s.shortForm || {}) },
    comments: { ...d.comments, ...(s.comments || {}) },
    engines: { ...d.engines, ...(s.engines || {}), api: { ...d.engines.api, ...((s.engines || {}).api || {}) } },
  };
};

globalThis.rbLoadSettings = async function () {
  const { settings } = await chrome.storage.local.get('settings');
  return globalThis.rbMergeSettings(settings);
};
