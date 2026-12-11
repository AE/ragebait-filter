import { PRESETS, apiOrigin } from '../engines/api.js';

const $ = (s) => document.querySelector(s);
let settings;

async function save() { await chrome.storage.local.set({ settings }); }

function renderApi() {
  const a = settings.engines.api;
  $('#provider').value = a.provider;
  $('#apiFields').hidden = a.provider === 'none';
  $('#baseUrl').value = a.baseUrl;
  $('#model').value = a.model;
  $('#key').value = a.key;
}

$('#provider').addEventListener('change', () => {
  const p = $('#provider').value;
  const preset = PRESETS[p] || {};
  settings.engines.api = { ...settings.engines.api, provider: p, kind: preset.kind || 'openai', baseUrl: preset.baseUrl || '', model: preset.model || settings.engines.api.model };
  renderApi();
});

$('#saveApi').addEventListener('click', async () => {
  const a = settings.engines.api;
  a.baseUrl = $('#baseUrl').value.trim();
  a.model = $('#model').value.trim();
  a.key = $('#key').value.trim();
  if (a.provider !== 'none') {
    const origin = apiOrigin(a);
    if (!origin) { $('#apiMsg').textContent = 'Enter a valid base URL.'; return; }
    // Ask for access to this one API host only (needs this click).
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) { $('#apiMsg').textContent = 'Permission denied; the key will not be used.'; return; }
  }
  await save();
  $('#apiMsg').textContent = 'Saved.';
});

$('#useNano').addEventListener('change', (e) => { settings.engines.useNano = e.target.checked; save(); });
$('#grayWidth').addEventListener('change', (e) => { settings.engines.grayWidth = Math.max(0, Math.min(50, Number(e.target.value) || 0)); save(); });
$('#clearCache').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'clear-cache' });
  $('#clearCache').textContent = 'Cache cleared';
});

const NAME = { positive: 'Not ragebait', gossip: 'Ragebait' };
async function renderOverrides() {
  const { overrides = {}, overrideTitles = {} } = await chrome.storage.local.get(['overrides', 'overrideTitles']);
  const tbody = $('#overrides tbody');
  tbody.textContent = '';
  const rows = Object.entries(overrideTitles).sort((a, b) => b[1].t - a[1].t);
  if (!rows.length) { tbody.innerHTML = '<tr><td colspan="3" class="muted">None yet. Click a flagged headline\'s badge to correct it.</td></tr>'; return; }
  for (const [k, v] of rows) {
    const tr = document.createElement('tr');
    const td1 = document.createElement('td'); td1.textContent = v.title;
    const td2 = document.createElement('td'); td2.textContent = NAME[v.category] || v.category;
    const td3 = document.createElement('td');
    const b = document.createElement('button'); b.textContent = 'Remove';
    b.addEventListener('click', async () => {
      delete overrides[k]; delete overrideTitles[k];
      await chrome.storage.local.set({ overrides, overrideTitles });
      renderOverrides();
    });
    td3.append(b);
    tr.append(td1, td2, td3);
    tbody.append(tr);
  }
}

(async () => {
  settings = await rbLoadSettings();
  $('#useNano').checked = settings.engines.useNano;
  $('#grayWidth').value = settings.engines.grayWidth;
  renderApi();
  renderOverrides();
})();
