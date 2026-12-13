const $ = (s) => document.querySelector(s);
let settings;

async function save() {
  await chrome.storage.local.set({ settings });
}

function toleranceHint(v) {
  if (v === 0) return 'Filters everything that is not positive.';
  if (v < 20) return 'Filters political news, outrage, drama and gossip.';
  if (v < 50) return 'Shows major news; filters outrage, drama and gossip.';
  if (v < 85) return 'Filters drama and gossip only.';
  if (v < 100) return 'Filters celebrity gossip only.';
  return 'Filters nothing.';
}

function render() {
  $('#enabled').checked = settings.enabled;
  document.querySelectorAll('#action button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === settings.action)));
  $('#tolerance').value = settings.tolerance;
  $('#toleranceOut').textContent = settings.tolerance;
  $('#toleranceHint').textContent = toleranceHint(settings.tolerance);
  document.querySelectorAll('[data-site]').forEach((c) => { c.checked = settings.sites[c.dataset.site]; });
  document.querySelectorAll('[data-sf]').forEach((c) => { c.checked = settings.shortForm[c.dataset.sf]; });
  document.querySelectorAll('[data-cm]').forEach((c) => { c.checked = settings.comments[c.dataset.cm]; });
}

async function status() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const s = await chrome.tabs.sendMessage(tab.id, { type: 'page-stats' });
    $('#pageStats').textContent = s.adapterOk
      ? `This page: ${s.flagged} flagged of ${s.scored} scored`
      : 'The filter is not finding headlines on this site. The site may have changed its layout.';
  } catch {
    $('#pageStats').textContent = 'Open YouTube, Reddit or Facebook to filter.';
  }
  const r = await chrome.runtime.sendMessage({ type: 'status' });
  if (!r?.ok) return;
  const local = { ready: `Local model ready (${r.local.mode})`, loading: 'Local model loading…', idle: 'Local model starting…', error: 'Local model failed to load' }[r.local.status];
  const nano = { available: 'Gemini Nano: on', downloadable: 'Gemini Nano: not downloaded', downloading: 'Gemini Nano: downloading…', unavailable: 'Gemini Nano: not supported on this device', unsupported: 'Gemini Nano: not available in this browser' }[r.nano] || '';
  $('#engineStatus').textContent = [local, nano, r.api ? 'API key: on' : ''].filter(Boolean).join(' · ');
  $('#nanoBtn').hidden = r.nano !== 'downloadable';
}

// The Prompt API needs a click to start the model download.
$('#nanoBtn').addEventListener('click', async () => {
  $('#nanoBtn').disabled = true;
  $('#nanoBtn').textContent = 'Downloading…';
  try {
    const s = await LanguageModel.create({
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => { $('#nanoBtn').textContent = `Downloading… ${Math.round(e.loaded * 100)}%`; });
      },
    });
    s.destroy();
    $('#nanoBtn').hidden = true;
  } catch {
    $('#nanoBtn').textContent = 'Download failed';
  }
  status();
});

$('#enabled').addEventListener('change', (e) => { settings.enabled = e.target.checked; save(); });
document.querySelectorAll('#action button').forEach((b) => b.addEventListener('click', () => { settings.action = b.dataset.value; render(); save(); }));
$('#tolerance').addEventListener('input', (e) => { settings.tolerance = Number(e.target.value); render(); });
$('#tolerance').addEventListener('change', save);
document.querySelectorAll('[data-site]').forEach((c) => c.addEventListener('change', () => { settings.sites[c.dataset.site] = c.checked; save(); }));
document.querySelectorAll('[data-sf]').forEach((c) => c.addEventListener('change', () => { settings.shortForm[c.dataset.sf] = c.checked; save(); }));
document.querySelectorAll('[data-cm]').forEach((c) => c.addEventListener('change', () => { settings.comments[c.dataset.cm] = c.checked; save(); }));
$('#openOptions').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });

(async () => {
  settings = await rbLoadSettings();
  render();
  status();
})();
