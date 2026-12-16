const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let paddleOcrInstance = null;
let paddleOcrInitPromise = null;

async function getPaddleOcr() {
  if (paddleOcrInstance) return paddleOcrInstance;
  if (!paddleOcrInitPromise) {
    paddleOcrInitPromise = (async () => {
      const mod = require('@gutenye/ocr-node');
      const Ocr = mod.default || mod;
      const instance = await Ocr.create();
      paddleOcrInstance = instance;
      return instance;
    })().catch((err) => {
      paddleOcrInitPromise = null;
      throw err;
    });
  }
  return paddleOcrInitPromise;
}

function formatPaddleResult(res) {
  const items = Array.isArray(res) ? res : (res && Array.isArray(res.texts) ? res.texts : []);
  if (!items.length) return '';

  const boxes = items
    .filter((item) => item && item.text && item.text.trim())
    .map((item) => {
      const pts = Array.isArray(item.box) ? item.box : [];
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const minX = xs.length ? Math.min(...xs) : 0;
      const minY = ys.length ? Math.min(...ys) : 0;
      const maxY = ys.length ? Math.max(...ys) : 0;
      return {
        text: item.text.trim(),
        x: minX,
        centerY: (minY + maxY) / 2,
        height: Math.max(10, maxY - minY),
      };
    });

  if (!boxes.length) return '';

  // Sort top-to-bottom, then group items on the same horizontal line
  boxes.sort((a, b) => a.centerY - b.centerY);
  const lines = [];
  for (const b of boxes) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && Math.abs(b.centerY - lastLine.avgY) < Math.max(lastLine.avgH, b.height) * 0.55) {
      lastLine.items.push(b);
      lastLine.avgY = (lastLine.avgY * (lastLine.items.length - 1) + b.centerY) / lastLine.items.length;
      lastLine.avgH = Math.max(lastLine.avgH, b.height);
    } else {
      lines.push({ avgY: b.centerY, avgH: b.height, items: [b] });
    }
  }

  return lines
    .map((line) => {
      line.items.sort((a, b) => a.x - b.x);
      return line.items.map((i) => i.text).join(' ');
    })
    .join('\n')
    .trim();
}

function runWindowsOcrFile(imagePath) {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(__dirname, 'ocr.ps1');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ImagePath', imagePath],
      { encoding: 'utf8', timeout: 15000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          return reject(new Error(stderr?.trim() || err.message || 'Windows OCR 识别失败'));
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

async function runOcrFromBase64(dataUrl) {
  const base64Data = dataUrl.replace(/^data:image\/\w+;base64,/, '');
  const tmpFile = path.join(os.tmpdir(), `float-trans-ocr-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
  fs.writeFileSync(tmpFile, Buffer.from(base64Data, 'base64'));

  try {
    // Primary: high-accuracy offline PaddleOCR v4 (excels at small Chinese/English screen text)
    try {
      const ocr = await getPaddleOcr();
      const res = await ocr.detect(tmpFile);
      const text = formatPaddleResult(res);
      if (text) return text;
    } catch (paddleErr) {
      console.warn('[OCR] PaddleOCR failed, falling back to Windows OCR:', paddleErr.message);
    }

    // Fallback: built-in Windows OCR
    return await runWindowsOcrFile(tmpFile);
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch (_) {
      // ignore cleanup errors
    }
  }
}

function sendCtrlC() {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(__dirname, 'copy-selection.ps1');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { encoding: 'utf8', timeout: 5000, windowsHide: true },
      (err) => {
        if (err) return reject(err);
        resolve();
      }
    );
  });
}

module.exports = {
  runWindowsOcrFromBase64: runOcrFromBase64,
  runOcrFromBase64,
  sendCtrlC,
};
