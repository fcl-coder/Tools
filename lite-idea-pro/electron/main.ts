import { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell } from 'electron';
import { spawn } from 'child_process';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import {
  buildWorkspaceIndex,
  invalidateFileIndex,
  readDirectory,
  readFileContent,
  scanGitRepoPaths,
  searchContentInFiles,
  searchWorkspaceFiles,
  writeFileContent,
} from './fsService';
import { readOfficePreview } from './officeService';
import * as git from './gitService';
import * as term from './terminalService';
import { generateWithAi } from './aiService';
import type { GitLogFilter } from '../src/types/ipc';

let mainWindow: BrowserWindow | null = null;

// Prevent GPU/HTTP disk cache lock conflicts on Windows & keep memory/disk footprint minimal
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('disable-http-cache');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// Set AppUserModelID so Windows taskbar uses our custom icon cleanly
if (process.platform === 'win32') {
  app.setAppUserModelId('com.liteideapro.app');
}

interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  isMaximized?: boolean;
}

function getWindowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState(): WindowState {
  const fallback: WindowState = { width: 1440, height: 900 };
  try {
    const raw = fsSync.readFileSync(getWindowStatePath(), 'utf8');
    const parsed = JSON.parse(raw) as WindowState;
    if (typeof parsed.width === 'number' && typeof parsed.height === 'number') {
      // Ensure saved position is still visible on at least one display
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        const visible = screen.getAllDisplays().some((d) => {
          const b = d.workArea;
          return (
            parsed.x! >= b.x - 100 &&
            parsed.x! < b.x + b.width - 100 &&
            parsed.y! >= b.y - 50 &&
            parsed.y! < b.y + b.height - 50
          );
        });
        if (!visible) {
          delete parsed.x;
          delete parsed.y;
        }
      }
      return parsed;
    }
  } catch {
    // ignore missing/corrupt state file
  }
  return fallback;
}

function saveWindowState(win: BrowserWindow) {
  if (win.isDestroyed()) return;
  const isMaximized = win.isMaximized();
  const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
  const state: WindowState = {
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    isMaximized,
  };
  try {
    fsSync.writeFileSync(getWindowStatePath(), JSON.stringify(state), 'utf8');
  } catch {
    // ignore
  }
}

function createWindow() {
  const iconPath = path.join(
    __dirname,
    process.platform === 'win32' ? '../build/icon.ico' : '../build/icon.png'
  );
  const winState = loadWindowState();

  mainWindow = new BrowserWindow({
    width: winState.width,
    height: winState.height,
    x: winState.x,
    y: winState.y,
    minWidth: 960,
    minHeight: 620,
    title: 'LiteIDEA Pro',
    icon: iconPath,
    backgroundColor: '#F7F8FA',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (winState.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.on('close', () => {
    if (mainWindow) saveWindowState(mainWindow);
  });

  // Hide default menu bar for clean IntelliJ-like toolbar look (still accessible via Alt or DevTools shortcut)
  Menu.setApplicationMenu(null);

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpc() {
  ipcMain.handle('dialog:selectFolder', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择工作区文件夹（支持包含多个项目仓库的父目录）',
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('workspace:getInfo', async (_e, rootPath: string) => {
    invalidateFileIndex(rootPath);
    const repoPaths = await scanGitRepoPaths(rootPath, 3);
    const repos = await Promise.all(repoPaths.map((rp) => git.getRepoSummary(rootPath, rp)));
    // Warm up lightweight filename index asynchronously so Project fuzzy search is instant (<5ms)
    setTimeout(() => {
      buildWorkspaceIndex(rootPath).catch(() => {});
    }, 100);
    return { rootPath, repos };
  });

  ipcMain.handle('fs:readDir', (_e, dirPath: string) => readDirectory(dirPath));
  ipcMain.handle('fs:readFile', (_e, filePath: string) => readFileContent(filePath));
  ipcMain.handle('office:readPreview', (_e, filePath: string) => readOfficePreview(filePath));
  ipcMain.handle('shell:openPath', (_e, filePath: string) => {
    shell.openPath(filePath);
  });
  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
  });
  ipcMain.handle('fs:writeFile', (_e, filePath: string, content: string) =>
    writeFileContent(filePath, content)
  );
  ipcMain.handle('fs:createFile', async (_e, filePath: string) => {
    try {
      await fs.writeFile(filePath, '', { flag: 'wx' });
      invalidateFileIndex();
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('fs:createDir', async (_e, dirPath: string) => {
    try {
      await fs.mkdir(dirPath, { recursive: true });
      invalidateFileIndex();
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('fs:renamePath', async (_e, oldPath: string, newPath: string) => {
    try {
      await fs.rename(oldPath, newPath);
      invalidateFileIndex();
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('fs:copyPath', async (_e, srcPath: string, targetDir: string) => {
    try {
      const resolvedSrc = path.resolve(srcPath);
      const resolvedDir = path.resolve(targetDir);
      const parsed = path.parse(resolvedSrc);
      let candidate = path.join(resolvedDir, parsed.base);

      // Prevent pasting a folder into itself
      if (
        resolvedDir.toLowerCase() === resolvedSrc.toLowerCase() ||
        resolvedDir.toLowerCase().startsWith(resolvedSrc.toLowerCase() + path.sep)
      ) {
        return { ok: false, error: '不能将文件夹粘贴到自身目录内' };
      }

      const exists = async (p: string) => {
        try {
          await fs.access(p);
          return true;
        } catch {
          return false;
        }
      };

      if (await exists(candidate)) {
        let counter = 1;
        while (true) {
          const suffix = counter === 1 ? ' - Copy' : ` - Copy (${counter})`;
          candidate = path.join(resolvedDir, `${parsed.name}${suffix}${parsed.ext}`);
          if (!(await exists(candidate))) break;
          counter++;
        }
      }

      await fs.cp(resolvedSrc, candidate, { recursive: true });
      invalidateFileIndex();
      return { ok: true, destPath: candidate };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('fs:deleteFile', async (_e, filePath: string) => {
    const resolved = path.resolve(filePath);
    try {
      await shell.trashItem(resolved);
      invalidateFileIndex();
      return { ok: true };
    } catch {
      try {
        await fs.rm(resolved, { recursive: true, force: true });
        invalidateFileIndex();
        return { ok: true };
      } catch (err: any) {
        return { ok: false, error: err?.message || String(err) };
      }
    }
  });
  ipcMain.handle('fs:revealInExplorer', (_e, filePath: string) => {
    shell.showItemInFolder(filePath);
  });
  ipcMain.handle('fs:openTerminal', (_e, dirPath: string) => {
    spawn('cmd.exe', ['/c', 'start', 'powershell.exe', '-NoExit'], {
      cwd: dirPath,
      detached: true,
      stdio: 'ignore',
    }).unref();
  });
  ipcMain.handle('git:appendGitignore', async (_e, repoPath: string, entry: string) => {
    try {
      const giPath = path.join(repoPath, '.gitignore');
      let existing = '';
      try {
        existing = await fs.readFile(giPath, 'utf8');
      } catch {
        // .gitignore does not exist yet
      }
      const normalized = entry.replace(/\\/g, '/');
      const lines = existing.split(/\r?\n/).map((l) => l.trim());
      if (!lines.includes(normalized)) {
        const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
        await fs.writeFile(giPath, `${existing}${prefix}${normalized}\n`, 'utf8');
      }
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('fs:searchFiles', (_e, rootPath: string, query: string) =>
    searchWorkspaceFiles(rootPath, query)
  );
  ipcMain.handle(
    'fs:searchInFiles',
    (_e, searchRoot: string, query: string, options?: { caseSensitive?: boolean; maxResults?: number; fileMask?: string }) =>
      searchContentInFiles(searchRoot, query, options)
  );

  ipcMain.handle('git:getCurrentUser', (_e, repoPath: string) => git.getCurrentUser(repoPath));
  ipcMain.handle('git:getBranches', (_e, repoPath: string) => git.getBranches(repoPath));
  ipcMain.handle('git:getLog', (_e, filter: GitLogFilter) => git.getLog(filter));
  ipcMain.handle('git:getCommitFiles', (_e, repoPath: string, hash: string) =>
    git.getCommitFiles(repoPath, hash)
  );
  ipcMain.handle('git:getCommitFileDiff', (_e, repoPath: string, hash: string, filePath: string, oldPath?: string) =>
    git.getCommitFileDiff(repoPath, hash, filePath, oldPath)
  );
  ipcMain.handle('git:getStatus', (_e, repoPath: string) => git.getStatus(repoPath));
  ipcMain.handle('git:getWorkingDiff', (_e, repoPath: string, filePath: string, staged: boolean, status?: string) =>
    git.getWorkingDiff(repoPath, filePath, staged, status)
  );

  ipcMain.handle('git:stageFiles', (_e, repoPath: string, files: string[]) => git.stageFiles(repoPath, files));
  ipcMain.handle('git:unstageFiles', (_e, repoPath: string, files: string[]) => git.unstageFiles(repoPath, files));
  ipcMain.handle('git:discardFiles', (_e, repoPath: string, files: string[]) => git.discardFiles(repoPath, files));
  ipcMain.handle('git:commit', (_e, repoPath: string, message: string, files: string[], amend?: boolean) =>
    git.commitFiles(repoPath, message, files, amend)
  );

  ipcMain.handle('git:checkout', (_e, repoPath: string, target: string, createBranch?: string) =>
    git.checkout(repoPath, target, createBranch)
  );
  ipcMain.handle('git:smartCheckout', (_e, repoPath: string, target: string, createBranch?: string) =>
    git.smartCheckout(repoPath, target, createBranch)
  );
  ipcMain.handle('git:merge', (_e, repoPath: string, branch: string) => git.mergeBranch(repoPath, branch));
  ipcMain.handle('git:deleteBranch', (_e, repoPath: string, branch: string, force?: boolean) =>
    git.deleteBranch(repoPath, branch, force)
  );
  ipcMain.handle('git:cherryPick', (_e, repoPath: string, hash: string) => git.cherryPick(repoPath, hash));
  ipcMain.handle('git:revertCommit', (_e, repoPath: string, hash: string) => git.revertCommit(repoPath, hash));
  ipcMain.handle('git:resetToCommit', (_e, repoPath: string, hash: string, mode: 'soft' | 'mixed' | 'hard') =>
    git.resetToCommit(repoPath, hash, mode)
  );
  ipcMain.handle('git:fetch', (_e, repoPath: string) => git.fetchRepo(repoPath));
  ipcMain.handle('git:backgroundFetch', (_e, repoPath: string) => git.backgroundFetchRepo(repoPath));
  ipcMain.handle('git:pull', (_e, repoPath: string) => git.pullRepo(repoPath));
  ipcMain.handle('git:push', (_e, repoPath: string) => git.pushRepo(repoPath));
  ipcMain.handle('git:updateBranch', (_e, repoPath: string, branch) => git.updateBranch(repoPath, branch));
  ipcMain.handle('git:pushBranch', (_e, repoPath: string, branch) => git.pushBranch(repoPath, branch));
  ipcMain.handle('git:getCreateMrUrl', (_e, repoPath: string, branchName?: string) =>
    git.getCreateMrUrl(repoPath, branchName)
  );

  ipcMain.handle('git:getStashes', (_e, repoPath: string) => git.getStashes(repoPath));
  ipcMain.handle('git:stashPush', (_e, repoPath: string, message?: string, includeUntracked?: boolean) =>
    git.stashPush(repoPath, message, includeUntracked)
  );
  ipcMain.handle('git:stashFiles', (_e, repoPath: string, ref: string) => git.getStashFiles(repoPath, ref));
  ipcMain.handle('git:stashDiff', (_e, repoPath: string, ref: string, filePath: string) =>
    git.getStashDiff(repoPath, ref, filePath)
  );
  ipcMain.handle('git:stashApply', (_e, repoPath: string, ref: string, pop?: boolean) =>
    git.stashApply(repoPath, ref, pop)
  );
  ipcMain.handle('git:stashDrop', (_e, repoPath: string, ref: string) => git.stashDrop(repoPath, ref));
  ipcMain.handle('git:getConflictFile', (_e, repoPath: string, filePath: string) =>
    git.getConflictFile(repoPath, filePath)
  );
  ipcMain.handle('git:resolveConflictFile', (_e, repoPath: string, filePath: string, resolvedContent: string) =>
    git.resolveConflictFile(repoPath, filePath, resolvedContent)
  );
  ipcMain.handle('ai:generate', (_e, config, repoPath: string, files: string[], mode: 'commit' | 'summary') =>
    generateWithAi(config, repoPath, files, mode)
  );

  ipcMain.handle('git:getConsoleLogs', () => git.getConsoleLogs());
  ipcMain.handle('git:clearConsoleLogs', () => git.clearConsoleLogs());

  git.addConsoleListener((entry) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('git:consoleUpdate', entry);
    }
  });

  ipcMain.handle('term:create', (_e, cwd: string) => term.createTerminal(cwd));
  ipcMain.handle('term:write', (_e, id: string, command: string) => term.writeTerminal(id, command));
  ipcMain.handle('term:complete', (_e, id: string, input: string) => term.completeTerminalInput(id, input));
  ipcMain.handle('term:interrupt', (_e, id: string) => term.interruptTerminal(id));
  ipcMain.handle('term:close', (_e, id: string) => term.closeTerminal(id));

  term.onTerminalOutput((ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('term:output', ev);
    }
  });
  term.onTerminalExit((ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('term:exit', ev);
    }
  });
  term.onTerminalCwd((ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('term:cwd', ev);
    }
  });
}

app.on('before-quit', () => {
  term.closeAllTerminals();
});

app.whenReady().then(() => {
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
