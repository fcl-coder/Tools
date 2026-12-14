import { contextBridge, ipcRenderer } from 'electron';
import type { ElectronAPI, GitConsoleEntry, GitLogFilter } from '../src/types/ipc';

const api: ElectronAPI = {
  selectFolder: () => ipcRenderer.invoke('dialog:selectFolder'),
  getWorkspaceInfo: (rootPath: string) => ipcRenderer.invoke('workspace:getInfo', rootPath),
  readDir: (dirPath: string) => ipcRenderer.invoke('fs:readDir', dirPath),
  readFile: (filePath: string) => ipcRenderer.invoke('fs:readFile', filePath),
  readOfficePreview: (filePath: string) => ipcRenderer.invoke('office:readPreview', filePath),
  openWithSystem: (filePath: string) => ipcRenderer.invoke('shell:openPath', filePath),
  openExternalUrl: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  writeFile: (filePath: string, content: string) => ipcRenderer.invoke('fs:writeFile', filePath, content),
  createFile: (filePath: string) => ipcRenderer.invoke('fs:createFile', filePath),
  createDir: (dirPath: string) => ipcRenderer.invoke('fs:createDir', dirPath),
  renamePath: (oldPath: string, newPath: string) => ipcRenderer.invoke('fs:renamePath', oldPath, newPath),
  copyPath: (srcPath: string, targetDir: string) => ipcRenderer.invoke('fs:copyPath', srcPath, targetDir),
  deleteFile: (filePath: string) => ipcRenderer.invoke('fs:deleteFile', filePath),
  revealInExplorer: (filePath: string) => ipcRenderer.invoke('fs:revealInExplorer', filePath),
  openTerminal: (dirPath: string) => ipcRenderer.invoke('fs:openTerminal', dirPath),
  appendGitignore: (repoPath: string, entry: string) => ipcRenderer.invoke('git:appendGitignore', repoPath, entry),
  searchFiles: (rootPath: string, query: string) => ipcRenderer.invoke('fs:searchFiles', rootPath, query),
  searchInFiles: (
    searchRoot: string,
    query: string,
    options?: { caseSensitive?: boolean; maxResults?: number; fileMask?: string }
  ) => ipcRenderer.invoke('fs:searchInFiles', searchRoot, query, options),

  gitGetCurrentUser: (repoPath: string) => ipcRenderer.invoke('git:getCurrentUser', repoPath),
  gitGetBranches: (repoPath: string) => ipcRenderer.invoke('git:getBranches', repoPath),
  gitGetLog: (filter: GitLogFilter) => ipcRenderer.invoke('git:getLog', filter),
  gitGetCommitFiles: (repoPath: string, hash: string) => ipcRenderer.invoke('git:getCommitFiles', repoPath, hash),
  gitGetCommitFileDiff: (repoPath: string, hash: string, filePath: string, oldPath?: string) =>
    ipcRenderer.invoke('git:getCommitFileDiff', repoPath, hash, filePath, oldPath),
  gitGetStatus: (repoPath: string) => ipcRenderer.invoke('git:getStatus', repoPath),
  gitGetWorkingDiff: (repoPath: string, filePath: string, staged: boolean, status?: string) =>
    ipcRenderer.invoke('git:getWorkingDiff', repoPath, filePath, staged, status),

  gitStageFiles: (repoPath: string, files: string[]) => ipcRenderer.invoke('git:stageFiles', repoPath, files),
  gitUnstageFiles: (repoPath: string, files: string[]) => ipcRenderer.invoke('git:unstageFiles', repoPath, files),
  gitDiscardFiles: (repoPath: string, files: string[]) => ipcRenderer.invoke('git:discardFiles', repoPath, files),
  gitCommit: (repoPath: string, message: string, files: string[], amend?: boolean) =>
    ipcRenderer.invoke('git:commit', repoPath, message, files, amend),

  gitCheckout: (repoPath: string, target: string, createBranch?: string) =>
    ipcRenderer.invoke('git:checkout', repoPath, target, createBranch),
  gitSmartCheckout: (repoPath: string, target: string, createBranch?: string) =>
    ipcRenderer.invoke('git:smartCheckout', repoPath, target, createBranch),
  gitMerge: (repoPath: string, branch: string) => ipcRenderer.invoke('git:merge', repoPath, branch),
  gitDeleteBranch: (repoPath: string, branch: string, force?: boolean) =>
    ipcRenderer.invoke('git:deleteBranch', repoPath, branch, force),
  gitCherryPick: (repoPath: string, hash: string) => ipcRenderer.invoke('git:cherryPick', repoPath, hash),
  gitRevertCommit: (repoPath: string, hash: string) => ipcRenderer.invoke('git:revertCommit', repoPath, hash),
  gitResetToCommit: (repoPath: string, hash: string, mode: 'soft' | 'mixed' | 'hard') =>
    ipcRenderer.invoke('git:resetToCommit', repoPath, hash, mode),
  gitFetch: (repoPath: string) => ipcRenderer.invoke('git:fetch', repoPath),
  gitBackgroundFetch: (repoPath: string) => ipcRenderer.invoke('git:backgroundFetch', repoPath),
  gitPull: (repoPath: string) => ipcRenderer.invoke('git:pull', repoPath),
  gitPush: (repoPath: string) => ipcRenderer.invoke('git:push', repoPath),
  gitUpdateBranch: (repoPath: string, branch) => ipcRenderer.invoke('git:updateBranch', repoPath, branch),
  gitPushBranch: (repoPath: string, branch) => ipcRenderer.invoke('git:pushBranch', repoPath, branch),
  gitGetCreateMrUrl: (repoPath: string, branchName?: string) =>
    ipcRenderer.invoke('git:getCreateMrUrl', repoPath, branchName),

  gitGetStashes: (repoPath: string) => ipcRenderer.invoke('git:getStashes', repoPath),
  gitStashPush: (repoPath: string, message?: string, includeUntracked?: boolean) =>
    ipcRenderer.invoke('git:stashPush', repoPath, message, includeUntracked),
  gitStashFiles: (repoPath: string, ref: string) => ipcRenderer.invoke('git:stashFiles', repoPath, ref),
  gitStashDiff: (repoPath: string, ref: string, filePath: string) =>
    ipcRenderer.invoke('git:stashDiff', repoPath, ref, filePath),
  gitStashApply: (repoPath: string, ref: string, pop?: boolean) =>
    ipcRenderer.invoke('git:stashApply', repoPath, ref, pop),
  gitStashDrop: (repoPath: string, ref: string) => ipcRenderer.invoke('git:stashDrop', repoPath, ref),
  gitGetConflictFile: (repoPath: string, filePath: string) =>
    ipcRenderer.invoke('git:getConflictFile', repoPath, filePath),
  gitResolveConflictFile: (repoPath: string, filePath: string, resolvedContent: string) =>
    ipcRenderer.invoke('git:resolveConflictFile', repoPath, filePath, resolvedContent),
  aiGenerate: (config, repoPath, files, mode) =>
    ipcRenderer.invoke('ai:generate', config, repoPath, files, mode),

  gitGetConsoleLogs: () => ipcRenderer.invoke('git:getConsoleLogs'),
  gitClearConsoleLogs: () => ipcRenderer.invoke('git:clearConsoleLogs'),
  onGitConsoleUpdate: (cb: (entry: GitConsoleEntry) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, entry: GitConsoleEntry) => cb(entry);
    ipcRenderer.on('git:consoleUpdate', handler);
    return () => ipcRenderer.removeListener('git:consoleUpdate', handler);
  },

  termCreate: (cwd: string) => ipcRenderer.invoke('term:create', cwd),
  termWrite: (id: string, command: string) => ipcRenderer.invoke('term:write', id, command),
  termComplete: (id: string, input: string) => ipcRenderer.invoke('term:complete', id, input),
  termInterrupt: (id: string) => ipcRenderer.invoke('term:interrupt', id),
  termClose: (id: string) => ipcRenderer.invoke('term:close', id),
  onTermOutput: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, ev: any) => cb(ev);
    ipcRenderer.on('term:output', handler);
    return () => ipcRenderer.removeListener('term:output', handler);
  },
  onTermExit: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, ev: any) => cb(ev);
    ipcRenderer.on('term:exit', handler);
    return () => ipcRenderer.removeListener('term:exit', handler);
  },
  onTermCwd: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, ev: any) => cb(ev);
    ipcRenderer.on('term:cwd', handler);
    return () => ipcRenderer.removeListener('term:cwd', handler);
  },
};

contextBridge.exposeInMainWorld('api', api);
