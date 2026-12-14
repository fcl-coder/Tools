export interface RepoInfo {
  name: string;
  path: string;
  relativePath: string;
  currentBranch: string;
  isDetached: boolean;
  changeCount: number;
  conflictCount: number;
  ahead: number;
  behind: number;
  lastCommitSubject?: string;
  lastCommitTimestamp?: number;
}

export interface FsEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  isGitRepo?: boolean;
  ext?: string;
}

export interface FileReadResult {
  path: string;
  content: string;
  isBinary: boolean;
  tooLarge: boolean;
  size: number;
  lineEnding: 'LF' | 'CRLF';
}

export interface GitBranch {
  name: string;
  fullName: string;
  isRemote: boolean;
  remoteName?: string;
  isCurrent: boolean;
  hash: string;
  upstream?: string;
  track?: string;
  ahead?: number;
  behind?: number;
}

export interface GitCommit {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  authorTimestamp: number;
  committerName: string;
  committerDate: string;
  subject: string;
  body: string;
  refs: string[];
}

export interface GitChangedFile {
  path: string;
  oldPath?: string;
  status: 'A' | 'M' | 'D' | 'R' | 'C' | 'U' | '?';
  indexStatus?: string;
  workTreeStatus?: string;
  staged?: boolean;
}

export interface GitStash {
  index: number;
  ref: string;
  message: string;
  date: string;
  hash: string;
}

export interface GitConsoleEntry {
  id: string;
  timestamp: string;
  repoName: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

export interface GitLogFilter {
  repoPath: string;
  branch?: string; // '' or undefined => --all, 'HEAD' => HEAD, or branch fullName
  user?: string;
  query?: string;
  dateSince?: string;
  pathFilter?: string;
  limit?: number;
  skip?: number;
}

export interface OfficePreviewResult {
  kind: 'docx' | 'excel' | 'pptx' | 'unsupported';
  html?: string;
  sheets?: { name: string; rows: string[][]; truncated: boolean }[];
  slides?: { index: number; texts: string[]; notes?: string }[];
  error?: string;
}

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  language: 'zh' | 'en';
}

export interface ContentSearchMatch {
  filePath: string;
  relativePath: string;
  line: number;
  column: number;
  lineText: string;
}

export interface ElectronAPI {
  selectFolder: () => Promise<string | null>;
  getWorkspaceInfo: (rootPath: string) => Promise<{ rootPath: string; repos: RepoInfo[] }>;
  readDir: (dirPath: string) => Promise<FsEntry[]>;
  readFile: (filePath: string) => Promise<FileReadResult>;
  readOfficePreview: (filePath: string) => Promise<OfficePreviewResult>;
  openWithSystem: (filePath: string) => Promise<void>;
  openExternalUrl: (url: string) => Promise<void>;
  writeFile: (filePath: string, content: string) => Promise<{ ok: boolean; error?: string }>;
  createFile: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  createDir: (dirPath: string) => Promise<{ ok: boolean; error?: string }>;
  renamePath: (oldPath: string, newPath: string) => Promise<{ ok: boolean; error?: string }>;
  copyPath: (srcPath: string, targetDir: string) => Promise<{ ok: boolean; destPath?: string; error?: string }>;
  deleteFile: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  revealInExplorer: (filePath: string) => Promise<void>;
  openTerminal: (dirPath: string) => Promise<void>;
  appendGitignore: (repoPath: string, entry: string) => Promise<{ ok: boolean; error?: string }>;
  searchFiles: (rootPath: string, query: string) => Promise<FsEntry[]>;
  searchInFiles: (
    searchRoot: string,
    query: string,
    options?: { caseSensitive?: boolean; maxResults?: number; fileMask?: string }
  ) => Promise<{ matches: ContentSearchMatch[]; truncated: boolean }>;

  gitGetCurrentUser: (repoPath: string) => Promise<{ name: string; email: string }>;
  gitGetBranches: (repoPath: string) => Promise<{ branches: GitBranch[]; currentBranch: string; tags: string[] }>;
  gitGetLog: (filter: GitLogFilter) => Promise<{ commits: GitCommit[]; hasMore: boolean }>;
  gitGetCommitFiles: (repoPath: string, hash: string) => Promise<GitChangedFile[]>;
  gitGetCommitFileDiff: (repoPath: string, hash: string, filePath: string, oldPath?: string) => Promise<string>;
  gitGetStatus: (repoPath: string) => Promise<GitChangedFile[]>;
  gitGetWorkingDiff: (repoPath: string, filePath: string, staged: boolean, status?: string) => Promise<string>;

  gitStageFiles: (repoPath: string, files: string[]) => Promise<{ ok: boolean; error?: string }>;
  gitUnstageFiles: (repoPath: string, files: string[]) => Promise<{ ok: boolean; error?: string }>;
  gitDiscardFiles: (repoPath: string, files: string[]) => Promise<{ ok: boolean; error?: string }>;
  gitCommit: (repoPath: string, message: string, files: string[], amend?: boolean) => Promise<{ ok: boolean; error?: string }>;

  gitCheckout: (repoPath: string, target: string, createBranch?: string) => Promise<{ ok: boolean; error?: string }>;
  gitSmartCheckout: (repoPath: string, target: string, createBranch?: string) => Promise<{ ok: boolean; warning?: string; error?: string }>;
  gitMerge: (repoPath: string, branch: string) => Promise<{ ok: boolean; error?: string }>;
  gitDeleteBranch: (repoPath: string, branch: string, force?: boolean) => Promise<{ ok: boolean; error?: string }>;
  gitCherryPick: (repoPath: string, hash: string) => Promise<{ ok: boolean; error?: string }>;
  gitRevertCommit: (repoPath: string, hash: string) => Promise<{ ok: boolean; error?: string }>;
  gitResetToCommit: (repoPath: string, hash: string, mode: 'soft' | 'mixed' | 'hard') => Promise<{ ok: boolean; error?: string }>;
  gitFetch: (repoPath: string) => Promise<{ ok: boolean; error?: string }>;
  gitBackgroundFetch: (repoPath: string) => Promise<{ fetched: boolean; changed: boolean }>;
  gitPull: (repoPath: string) => Promise<{ ok: boolean; error?: string }>;
  gitPush: (repoPath: string) => Promise<{ ok: boolean; mrUrl?: string; error?: string }>;
  gitUpdateBranch: (repoPath: string, branch: GitBranch) => Promise<{ ok: boolean; error?: string }>;
  gitPushBranch: (repoPath: string, branch: GitBranch) => Promise<{ ok: boolean; mrUrl?: string; error?: string }>;
  gitGetCreateMrUrl: (repoPath: string, branchName?: string) => Promise<string | null>;

  gitGetStashes: (repoPath: string) => Promise<GitStash[]>;
  gitStashPush: (repoPath: string, message?: string, includeUntracked?: boolean) => Promise<{ ok: boolean; error?: string }>;
  gitStashFiles: (repoPath: string, ref: string) => Promise<GitChangedFile[]>;
  gitStashDiff: (repoPath: string, ref: string, filePath: string) => Promise<string>;
  gitStashApply: (repoPath: string, ref: string, pop?: boolean) => Promise<{ ok: boolean; error?: string }>;
  gitStashDrop: (repoPath: string, ref: string) => Promise<{ ok: boolean; error?: string }>;
  gitGetConflictFile: (repoPath: string, filePath: string) => Promise<{ content: string; error?: string }>;
  gitResolveConflictFile: (repoPath: string, filePath: string, resolvedContent: string) => Promise<{ ok: boolean; error?: string }>;
  aiGenerate: (
    config: AiConfig,
    repoPath: string,
    files: string[],
    mode: 'commit' | 'summary'
  ) => Promise<{ ok: boolean; content?: string; error?: string }>;

  gitGetConsoleLogs: () => Promise<GitConsoleEntry[]>;
  gitClearConsoleLogs: () => Promise<void>;
  onGitConsoleUpdate: (cb: (entry: GitConsoleEntry) => void) => () => void;

  termCreate: (cwd: string) => Promise<{ id: string; cwd: string; name: string }>;
  termWrite: (id: string, command: string) => Promise<{ ok: boolean; error?: string }>;
  termComplete: (id: string, input: string) => Promise<{ prefixStart: number; candidates: string[] }>;
  termInterrupt: (id: string) => Promise<{ ok: boolean }>;
  termClose: (id: string) => Promise<void>;
  onTermOutput: (cb: (ev: { id: string; data: string; stream: 'stdout' | 'stderr' | 'system' }) => void) => () => void;
  onTermExit: (cb: (ev: { id: string; exitCode: number | null }) => void) => () => void;
  onTermCwd: (cb: (ev: { id: string; cwd: string; name: string }) => void) => () => void;
}

declare global {
  interface Window {
    api: ElectronAPI;
  }
}
