const sourceInput = document.getElementById('sourceInput');
const outputText = document.getElementById('outputText');
const sourceLabel = document.getElementById('sourceLabel');
const targetLabel = document.getElementById('targetLabel');
const charCount = document.getElementById('charCount');
const loadingDot = document.getElementById('loadingDot');
const engineBadge = document.getElementById('engineBadge');
const directionBtn = document.getElementById('directionBtn');
const ocrBtn = document.getElementById('ocrBtn');
const pinBtn = document.getElementById('pinBtn');
const settingsBtn = document.getElementById('settingsBtn');
const hideBtn = document.getElementById('hideBtn');
const clearBtn = document.getElementById('clearBtn');
const copyBtn = document.getElementById('copyBtn');
const swapBtn = document.getElementById('swapBtn');

// Settings elements
const settingsPanel = document.getElementById('settingsPanel');
const closeSettingsBtn = document.getElementById('closeSettingsBtn');
const engineModeSelect = document.getElementById('engineModeSelect');
const preloadBtn = document.getElementById('preloadBtn');
const offlineStatusText = document.getElementById('offlineStatusText');
const offlineProgressWrap = document.getElementById('offlineProgressWrap');
const offlineProgressBar = document.getElementById('offlineProgressBar');
const useHfMirrorCheck = document.getElementById('useHfMirrorCheck');
const dimOnBlurCheck = document.getElementById('dimOnBlurCheck');
const llmConfigBox = document.getElementById('llmConfigBox');
const llmBaseUrl = document.getElementById('llmBaseUrl');
const llmModel = document.getElementById('llmModel');
const llmTone = document.getElementById('llmTone');
const llmApiKey = document.getElementById('llmApiKey');

const DIRECTIONS = [
  { id: 'auto', label: '自动中⇄英' },
  { id: 'zh-en', label: '中文 → 英文' },
  { id: 'en-zh', label: '英文 → 中文' },
];

let directionIdx = 0;
let debounceTimer = null;
let requestSeq = 0;
let currentOutput = '';

function updateDirectionLabels(direction) {
  if (direction === 'zh-en') {
    sourceLabel.textContent = '中文';
    targetLabel.textContent = '英文';
  } else if (direction === 'en-zh') {
    sourceLabel.textContent = '英文';
    targetLabel.textContent = '中文';
  } else {
    sourceLabel.textContent = '原文';
    targetLabel.textContent = '译文';
  }
}

async function runTranslate() {
  const text = sourceInput.value;
  charCount.textContent = String(text.length);

  if (!text.trim()) {
    currentOutput = '';
    outputText.textContent = '';
    outputText.classList.remove('error');
    loadingDot.classList.add('hidden');
    updateDirectionLabels(DIRECTIONS[directionIdx].id);
    return;
  }

  const seq = ++requestSeq;
  loadingDot.classList.remove('hidden');

  try {
    const res = await window.translatorAPI.translate({
      text,
      forcedDirection: DIRECTIONS[directionIdx].id,
    });
    if (seq !== requestSeq) return;
    currentOutput = res.text || '';
    outputText.textContent = currentOutput;
    outputText.classList.remove('error');
    updateDirectionLabels(res.direction);
    if (res.engineLabel) {
      engineBadge.textContent = res.engineLabel;
    }
  } catch (err) {
    if (seq !== requestSeq) return;
    currentOutput = '';
    outputText.textContent = `翻译失败：${err.message || err}`;
    outputText.classList.add('error');
  } finally {
    if (seq === requestSeq) {
      loadingDot.classList.add('hidden');
    }
  }
}

function scheduleTranslate(delay = 320) {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(runTranslate, delay);
}

sourceInput.addEventListener('input', () => {
  charCount.textContent = String(sourceInput.value.length);
  scheduleTranslate(320);
});

directionBtn.addEventListener('click', () => {
  directionIdx = (directionIdx + 1) % DIRECTIONS.length;
  directionBtn.textContent = DIRECTIONS[directionIdx].label;
  updateDirectionLabels(DIRECTIONS[directionIdx].id);
  if (sourceInput.value.trim()) {
    scheduleTranslate(50);
  }
});

clearBtn.addEventListener('click', () => {
  sourceInput.value = '';
  runTranslate();
  sourceInput.focus();
});

copyBtn.addEventListener('click', async () => {
  if (!currentOutput) return;
  await window.translatorAPI.copyText(currentOutput);
  const old = copyBtn.textContent;
  copyBtn.textContent = '已复制 ✓';
  setTimeout(() => {
    copyBtn.textContent = old;
  }, 1000);
});

swapBtn.addEventListener('click', () => {
  if (!currentOutput) return;
  sourceInput.value = currentOutput;
  directionIdx = 0;
  directionBtn.textContent = DIRECTIONS[0].label;
  scheduleTranslate(50);
  sourceInput.focus();
});

pinBtn.addEventListener('click', async () => {
  const pinned = await window.translatorAPI.togglePin();
  pinBtn.classList.toggle('active', pinned);
});

ocrBtn.addEventListener('click', () => {
  window.translatorAPI.startScreenshotOcr();
});

hideBtn.addEventListener('click', () => {
  window.translatorAPI.hideWindow();
});

// Settings drawer
function syncLlmVisibility() {
  llmConfigBox.classList.toggle('hidden', engineModeSelect.value !== 'llm');
}

settingsBtn.addEventListener('click', () => {
  settingsPanel.classList.toggle('hidden');
});

closeSettingsBtn.addEventListener('click', () => {
  settingsPanel.classList.add('hidden');
  sourceInput.focus();
});

async function persistSettings() {
  syncLlmVisibility();
  const patch = {
    engineMode: engineModeSelect.value,
    useHfMirror: useHfMirrorCheck.checked,
    dimOnBlur: dimOnBlurCheck.checked,
    llmBaseUrl: llmBaseUrl.value.trim(),
    llmModel: llmModel.value.trim(),
    llmTone: llmTone.value,
    llmApiKey: llmApiKey.value.trim(),
  };
  await window.translatorAPI.saveConfig(patch);
  if (sourceInput.value.trim()) {
    scheduleTranslate(100);
  }
}

[engineModeSelect, useHfMirrorCheck, dimOnBlurCheck, llmTone].forEach((el) => {
  el.addEventListener('change', persistSettings);
});

[llmBaseUrl, llmModel, llmApiKey].forEach((el) => {
  el.addEventListener('change', persistSettings);
});

preloadBtn.addEventListener('click', async () => {
  preloadBtn.disabled = true;
  preloadBtn.textContent = '正在下载加载...';
  offlineProgressWrap.classList.remove('hidden');
  offlineProgressBar.style.width = '5%';
  try {
    await window.translatorAPI.preloadOfflineModels();
    offlineStatusText.textContent = '✓ 中英双向离线模型已全部就绪，现在完全断网也可实时翻译！';
    offlineProgressBar.style.width = '100%';
    preloadBtn.textContent = '离线模型已就绪';
    engineBadge.textContent = '本地离线 (Opus-MT)';
  } catch (err) {
    offlineStatusText.textContent = `加载失败：${err.message || err}`;
    preloadBtn.disabled = false;
    preloadBtn.textContent = '重试下载离线模型';
  }
});

window.translatorAPI.onOfflineProgress((info) => {
  offlineProgressWrap.classList.remove('hidden');
  if (typeof info.progress === 'number') {
    offlineProgressBar.style.width = `${info.progress}%`;
  }
  const tag = info.direction === 'zh-en' ? '[中→英]' : '[英→中]';
  offlineStatusText.textContent = `${tag} ${info.message || ''}`;
});

window.translatorAPI.onWindowFocused(() => {
  if (settingsPanel.classList.contains('hidden')) {
    sourceInput.focus();
  }
});

window.translatorAPI.onExternalText(({ text, source }) => {
  settingsPanel.classList.add('hidden');
  sourceInput.value = text || '';
  charCount.textContent = String(sourceInput.value.length);
  directionIdx = 0;
  directionBtn.textContent = DIRECTIONS[0].label;
  if (source) {
    engineBadge.textContent = `${source} · 翻译中...`;
  }
  runTranslate();
  sourceInput.focus();
});

window.translatorAPI.onStatusToast((message) => {
  if (message) {
    engineBadge.textContent = message;
  }
});

// Keyboard shortcuts
document.addEventListener('keydown', async (e) => {
  if (e.key === 'Escape') {
    if (!settingsPanel.classList.contains('hidden')) {
      settingsPanel.classList.add('hidden');
      sourceInput.focus();
    } else {
      window.translatorAPI.hideWindow();
    }
  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    if (currentOutput) {
      e.preventDefault();
      await window.translatorAPI.copyAndHide(currentOutput);
    }
  }
});

// Init from persisted config
async function init() {
  const cfg = await window.translatorAPI.getConfig();
  pinBtn.classList.toggle('active', !!cfg.alwaysOnTop);
  engineModeSelect.value = cfg.engineMode || 'offline-first';
  useHfMirrorCheck.checked = cfg.useHfMirror !== false;
  dimOnBlurCheck.checked = cfg.dimOnBlur !== false;
  llmBaseUrl.value = cfg.llmBaseUrl || '';
  llmModel.value = cfg.llmModel || '';
  llmTone.value = cfg.llmTone || '自然流畅';
  llmApiKey.value = cfg.llmApiKey || '';
  syncLlmVisibility();

  const status = await window.translatorAPI.getOfflineStatus();
  if (status['zh-en']?.state === 'ready' && status['en-zh']?.state === 'ready') {
    offlineStatusText.textContent = '✓ 中英双向离线模型已就绪';
    preloadBtn.textContent = '离线模型已就绪';
    preloadBtn.disabled = true;
  }
}

init();
