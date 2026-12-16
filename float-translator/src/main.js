const { app, BrowserWindow, globalShortcut, ipcMain, Tray, Menu, nativeImage, clipboard, screen, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const { TranslatorEngine } = require('./translator');
const { runWindowsOcrFromBase64, sendCtrlC } = require('./ocr');

const DEFAULT_CONFIG = {
  width: 440,
  height: 360,
  x: null,
  y: null,
  alwaysOnTop: true,
  dimOnBlur: true,
  blurOpacity: 0.78,
  engineMode: 'offline-first', // 'offline-first' | 'offline-only' | 'free-api' | 'llm'
  useHfMirror: true,
  llmBaseUrl: 'https://api.deepseek.com/v1',
  llmApiKey: '',
  llmModel: 'deepseek-chat',
  llmTone: '自然流畅',
  shortcut: 'Alt+T',
  selectionShortcut: 'Alt+D',
  ocrShortcut: 'Alt+X',
};

let mainWindow = null;
let captureWindow = null;
let tray = null;
let config = { ...DEFAULT_CONFIG };
let engine = null;
let saveBoundsTimer = null;
let wasVisibleBeforeCapture = false;

function getConfigPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  try {
    const p = getConfigPath();
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      config = { ...DEFAULT_CONFIG, ...raw };
    }
  } catch (_) {
    config = { ...DEFAULT_CONFIG };
  }
}

function saveConfig() {
  try {
    const p = getConfigPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(config, null, 2), 'utf8');
  } catch (_) {
    // ignore
  }
}

// Create a crisp 16x16 RGBA icon directly in memory (no external asset files needed)
function createTrayIcon() {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const inCorner =
        (x < 2 && y < 2) ||
        (x >= size - 2 && y < 2) ||
        (x < 2 && y >= size - 2) ||
        (x >= size - 2 && y >= size - 2);
      if (inCorner) {
        buf[idx + 3] = 0;
        continue;
      }
      // Draw a white "T" letter inside an indigo rounded badge
      const isT = (y >= 3 && y <= 5 && x >= 3 && x <= 12) || (y >= 6 && y <= 12 && x >= 7 && x <= 8);
      if (isT) {
        buf[idx] = 255;     // B
        buf[idx + 1] = 255; // G
        buf[idx + 2] = 255; // R
        buf[idx + 3] = 255; // A
      } else {
        // BGRA format on Windows for createFromBitmap
        buf[idx] = 241;     // B (#6366f1 -> R=99, G=102, B=241)
        buf[idx + 1] = 102; // G
        buf[idx + 2] = 99;  // R
        buf[idx + 3] = 255; // A
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function createWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: screenW, height: screenH } = primaryDisplay.workAreaSize;

  const winWidth = Math.max(320, config.width || 440);
  const winHeight = Math.max(240, config.height || 360);
  const winX = typeof config.x === 'number' ? config.x : Math.round(screenW - winWidth - 36);
  const winY = typeof config.y === 'number' ? config.y : Math.round(screenH - winHeight - 48);

  mainWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    x: winX,
    y: winY,
    minWidth: 320,
    minHeight: 240,
    frame: false,
    transparent: true,
    resizable: true,
    alwaysOnTop: config.alwaysOnTop,
    skipTaskbar: false,
    hasShadow: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  const scheduleSaveBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    clearTimeout(saveBoundsTimer);
    saveBoundsTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const bounds = mainWindow.getBounds();
      config.x = bounds.x;
      config.y = bounds.y;
      config.width = bounds.width;
      config.height = bounds.height;
      saveConfig();
    }, 300);
  };

  mainWindow.on('resize', scheduleSaveBounds);
  mainWindow.on('move', scheduleSaveBounds);

  mainWindow.on('blur', () => {
    if (config.dimOnBlur && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(config.blurOpacity || 0.78);
    }
  });

  mainWindow.on('focus', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(1);
      mainWindow.webContents.send('window-focused');
    }
  });

  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function showAndFocusWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  mainWindow.show();
  mainWindow.setOpacity(1);
  mainWindow.focus();
}

function toggleWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide();
  } else {
    showAndFocusWindow();
  }
}

async function handleSelectionTranslate() {
  const previousClipboard = clipboard.readText();
  const sentinel = `__FLOAT_TRANS_SENTINEL_${Date.now()}__`;
  clipboard.writeText(sentinel);

  try {
    await sendCtrlC();
  } catch (_) {
    clipboard.writeText(previousClipboard);
    return;
  }

  await new Promise((r) => setTimeout(r, 150));
  const copied = clipboard.readText();
  // Restore user's original clipboard so selection translate doesn't clobber it
  clipboard.writeText(previousClipboard);

  const text = copied && copied !== sentinel ? copied.trim() : '';
  showAndFocusWindow();
  if (text && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('external-text', { text, source: '划词翻译' });
  } else if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('status-toast', '未检测到选中文字，请先划选文本再按 Alt+D');
  }
}

async function startScreenshotOcr() {
  if (captureWindow && !captureWindow.isDestroyed()) {
    captureWindow.focus();
    return;
  }

  wasVisibleBeforeCapture = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
  if (wasVisibleBeforeCapture) {
    mainWindow.hide();
    // Wait briefly so the floating window disappears from the desktop before capture
    await new Promise((r) => setTimeout(r, 140));
  }

  const cursorPoint = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursorPoint);
  const { bounds, scaleFactor } = display;

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.max(1, Math.round(bounds.width * scaleFactor)),
      height: Math.max(1, Math.round(bounds.height * scaleFactor)),
    },
  });

  const matchedSource =
    sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];

  if (!matchedSource) {
    if (wasVisibleBeforeCapture) showAndFocusWindow();
    return;
  }

  const dataUrl = matchedSource.thumbnail.toDataURL();

  captureWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, 'capture-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  captureWindow.setAlwaysOnTop(true, 'screen-saver');
  captureWindow.loadFile(path.join(__dirname, 'renderer', 'capture.html'));
  captureWindow.webContents.once('did-finish-load', () => {
    if (captureWindow && !captureWindow.isDestroyed()) {
      captureWindow.webContents.send('init-capture', { dataUrl, scaleFactor });
    }
  });
  captureWindow.on('closed', () => {
    captureWindow = null;
  });
}

function closeCaptureWindow() {
  if (captureWindow && !captureWindow.isDestroyed()) {
    captureWindow.close();
  }
  captureWindow = null;
}

function setupTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip(`浮窗翻译 (${config.shortcut || 'Alt+T'} 呼出/隐藏)`);
  const contextMenu = Menu.buildFromTemplate([
    { label: `显示 / 隐藏 (${config.shortcut || 'Alt+T'})`, click: () => toggleWindow() },
    { label: `划词翻译 (${config.selectionShortcut || 'Alt+D'})`, click: () => handleSelectionTranslate() },
    { label: `截图 OCR 翻译 (${config.ocrShortcut || 'Alt+X'})`, click: () => startScreenshotOcr() },
    { type: 'separator' },
    {
      label: '始终置顶',
      type: 'checkbox',
      checked: config.alwaysOnTop,
      click: (item) => {
        config.alwaysOnTop = item.checked;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(config.alwaysOnTop);
        }
        saveConfig();
      },
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        app.isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
  tray.on('click', () => toggleWindow());
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  const pairs = [
    [config.shortcut || 'Alt+T', () => toggleWindow()],
    [config.selectionShortcut || 'Alt+D', () => handleSelectionTranslate()],
    [config.ocrShortcut || 'Alt+X', () => startScreenshotOcr()],
  ];
  for (const [acc, handler] of pairs) {
    try {
      globalShortcut.register(acc, handler);
    } catch (_) {
      // ignore invalid shortcut
    }
  }
}

function setupIpc() {
  const sendProgress = (data) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('offline-progress', data);
    }
  };

  ipcMain.handle('translate', async (_, { text, forcedDirection }) => {
    return engine.translate(text, { config, forcedDirection }, sendProgress);
  });

  ipcMain.handle('get-config', () => config);

  ipcMain.handle('save-config', (_, patch) => {
    const oldShortcut = config.shortcut;
    config = { ...config, ...patch };
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(!!config.alwaysOnTop);
      if (!config.dimOnBlur) {
        mainWindow.setOpacity(1);
      }
    }
    if (patch.shortcut && patch.shortcut !== oldShortcut) {
      registerShortcuts();
    }
    saveConfig();
    return config;
  });

  ipcMain.handle('toggle-pin', () => {
    config.alwaysOnTop = !config.alwaysOnTop;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(config.alwaysOnTop);
    }
    saveConfig();
    return config.alwaysOnTop;
  });

  ipcMain.handle('hide-window', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
  });

  ipcMain.handle('copy-text', (_, text) => {
    clipboard.writeText(text || '');
    return true;
  });

  ipcMain.handle('copy-and-hide', (_, text) => {
    clipboard.writeText(text || '');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
    return true;
  });

  ipcMain.handle('get-offline-status', () => engine.getOfflineStatus());

  ipcMain.handle('preload-offline-models', async () => {
    const useMirror = config.useHfMirror !== false;
    await engine.ensureOfflineModel('zh-en', { useMirror, onProgress: sendProgress });
    await engine.ensureOfflineModel('en-zh', { useMirror, onProgress: sendProgress });
    return engine.getOfflineStatus();
  });

  ipcMain.handle('start-screenshot-ocr', async () => {
    await startScreenshotOcr();
    return true;
  });

  ipcMain.on('capture-cancel', () => {
    closeCaptureWindow();
    if (wasVisibleBeforeCapture) {
      showAndFocusWindow();
    }
  });

  ipcMain.on('capture-crop-done', async (_, croppedDataUrl) => {
    closeCaptureWindow();
    showAndFocusWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('status-toast', '正在本地 OCR 识别截图...');
    }
    try {
      const text = await runWindowsOcrFromBase64(croppedDataUrl);
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (text) {
          mainWindow.webContents.send('external-text', { text, source: '截图 OCR' });
        } else {
          mainWindow.webContents.send('status-toast', '未在截图中识别到文字，请框选更清晰的区域');
        }
      }
    } catch (err) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('status-toast', `OCR 失败：${err.message || err}`);
      }
    }
  });
}

app.whenReady().then(() => {
  loadConfig();
  const modelCacheDir = path.join(app.getPath('userData'), 'models');
  engine = new TranslatorEngine(modelCacheDir);
  createWindow();
  setupTray();
  registerShortcuts();
  setupIpc();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
