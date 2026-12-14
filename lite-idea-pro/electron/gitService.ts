import { execFile } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import type {
  GitBranch,
  GitChangedFile,
  GitCommit,
  GitConsoleEntry,
  GitLogFilter,
  GitStash,
  RepoInfo,
} from '../src/types/ipc';

type ConsoleListener = (entry: GitConsoleEntry) => void;

const consoleLogs: GitConsoleEntry[] = [];
const listeners = new Set<ConsoleListener>();
let logCounter = 1;

export function addConsoleListener(fn: ConsoleListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getConsoleLogs(): GitConsoleEntry[] {
  return [...consoleLogs];
}

export function clearConsoleLogs(): void {
  consoleLogs.length = 0;
}

function recordConsole(entry: GitConsoleEntry) {
  consoleLogs.push(entry);
  if (consoleLogs.length > 250) {
    consoleLogs.shift();
  }
  for (const fn of listeners) {
    fn(entry);
  }
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export function runGit(
  repoPath: string,
  args: string[],
  options?: { logToConsole?: boolean }
): Promise<ExecResult> {
  const start = Date.now();
  const fullArgs = ['-c', 'core.quotepath=false', ...args];
  const shouldLog = options?.logToConsole ?? true;

  return new Promise((resolve) => {
    execFile(
      'git',
      fullArgs,
      {
        cwd: repoPath,
        maxBuffer: 30 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        const exitCode = error ? (typeof (error as any).code === 'number' ? (error as any).code : 1) : 0;
        const durationMs = Date.now() - start;

        if (shouldLog) {
          const entry: GitConsoleEntry = {
            id: String(logCounter++),
            timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
            repoName: path.basename(repoPath),
            command: `git ${args.join(' ')}`,
            stdout: (stdout || '').slice(0, 6000),
            stderr: (stderr || '').slice(0, 4000),
            exitCode,
            durationMs,
          };
          recordConsole(entry);
        }

        resolve({
          stdout: stdout || '',
          stderr: stderr || '',
          exitCode,
        });
      }
    );
  });
}

export async function getRepoSummary(rootPath: string, repoPath: string): Promise<RepoInfo> {
  const [branchRes, statusRes, trackRes, lastLogRes] = await Promise.all([
    runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'], { logToConsole: false }),
    runGit(repoPath, ['status', '--porcelain=v1'], { logToConsole: false }),
    runGit(repoPath, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'], { logToConsole: false }),
    runGit(repoPath, ['log', '-1', '--pretty=format:%at\x1f%s'], { logToConsole: false }),
  ]);

  let currentBranch = branchRes.stdout.trim();
  let isDetached = false;
  if (!currentBranch || currentBranch === 'HEAD') {
    const hashRes = await runGit(repoPath, ['rev-parse', '--short', 'HEAD'], { logToConsole: false });
    currentBranch = hashRes.stdout.trim() || 'HEAD';
    isDetached = true;
  }

  const lines = statusRes.stdout
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);

  let conflictCount = 0;
  for (const line of lines) {
    if (line.length >= 2) {
      const xy = line.slice(0, 2);
      if (xy.includes('U') || xy === 'AA' || xy === 'DD') conflictCount++;
    }
  }

  let ahead = 0;
  let behind = 0;
  if (trackRes.exitCode === 0 && trackRes.stdout.trim()) {
    const parts = trackRes.stdout.trim().split(/\s+/);
    ahead = parseInt(parts[0], 10) || 0;
    behind = parseInt(parts[1], 10) || 0;
  }

  let lastCommitTimestamp: number | undefined;
  let lastCommitSubject: string | undefined;
  if (lastLogRes.exitCode === 0 && lastLogRes.stdout.trim()) {
    const [ts, subj] = lastLogRes.stdout.trim().split('\x1f');
    lastCommitTimestamp = Number(ts) || undefined;
    lastCommitSubject = subj || undefined;
  }

  const rel = path.relative(rootPath, repoPath);

  return {
    name: path.basename(repoPath),
    path: repoPath,
    relativePath: rel || '.',
    currentBranch,
    isDetached,
    changeCount: lines.length,
    conflictCount,
    ahead,
    behind,
    lastCommitSubject,
    lastCommitTimestamp,
  };
}

export async function getCurrentUser(repoPath: string): Promise<{ name: string; email: string }> {
  const [nameRes, emailRes] = await Promise.all([
    runGit(repoPath, ['config', 'user.name'], { logToConsole: false }),
    runGit(repoPath, ['config', 'user.email'], { logToConsole: false }),
  ]);
  return {
    name: nameRes.stdout.trim(),
    email: emailRes.stdout.trim(),
  };
}

export async function getBranches(repoPath: string): Promise<{
  branches: GitBranch[];
  currentBranch: string;
  tags: string[];
}> {
  const sep = '\x1f';
  const format = [
    '%(refname:short)',
    '%(refname)',
    '%(HEAD)',
    '%(objectname:short)',
    '%(upstream:short)',
    '%(upstream:track,nobracket)',
  ].join(sep);

  const [refRes, tagRes] = await Promise.all([
    runGit(
      repoPath,
      ['for-each-ref', '--sort=-committerdate', `--format=${format}`, 'refs/heads', 'refs/remotes'],
      { logToConsole: false }
    ),
    runGit(repoPath, ['tag', '--sort=-creatordate'], { logToConsole: false }),
  ]);

  const branches: GitBranch[] = [];
  let currentBranch = '';

  for (const line of refRes.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [shortName, fullName, headMark, hash, upstream, track] = line.split(sep);
    if (!fullName) continue;
    if (shortName.endsWith('/HEAD') || fullName.endsWith('/HEAD')) continue;

    const isRemote = fullName.startsWith('refs/remotes/');
    const isCurrent = headMark === '*';
    let remoteName: string | undefined;
    let displayName = shortName;

    if (isRemote) {
      const idx = shortName.indexOf('/');
      if (idx > 0) {
        remoteName = shortName.slice(0, idx);
        displayName = shortName.slice(idx + 1);
      }
    }

    if (isCurrent) {
      currentBranch = shortName;
    }

    const aheadMatch = track ? track.match(/ahead\s+(\d+)/i) : null;
    const behindMatch = track ? track.match(/behind\s+(\d+)/i) : null;
    const ahead = aheadMatch ? parseInt(aheadMatch[1], 10) : 0;
    const behind = behindMatch ? parseInt(behindMatch[1], 10) : 0;

    branches.push({
      name: displayName,
      fullName: shortName,
      isRemote,
      remoteName,
      isCurrent,
      hash: hash || '',
      upstream: upstream || undefined,
      track: track || undefined,
      ahead,
      behind,
    });
  }

  const tags = tagRes.stdout
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 100);

  return { branches, currentBranch, tags };
}

export async function getLog(filter: GitLogFilter): Promise<{ commits: GitCommit[]; hasMore: boolean }> {
  const limit = filter.limit ?? 250;
  const skip = filter.skip ?? 0;
  const fetchCount = limit + 1;

  const recSep = '\x1e';
  const fldSep = '\x1f';
  const format = [
    '%H',
    '%h',
    '%P',
    '%an',
    '%ae',
    '%ai',
    '%at',
    '%cn',
    '%ci',
    '%s',
    '%b',
    '%D',
  ].join(fldSep);

  const args: string[] = [
    'log',
    '--date-order',
    `--max-count=${fetchCount}`,
    `--skip=${skip}`,
    `--pretty=format:${recSep}${format}`,
  ];

  if (filter.branch && filter.branch !== '__ALL__') {
    args.push(filter.branch);
  } else {
    args.push('--all');
  }

  if (filter.user && filter.user.trim()) {
    args.push(`--author=${filter.user.trim()}`);
  }

  if (filter.dateSince && filter.dateSince.trim()) {
    args.push(`--since=${filter.dateSince.trim()}`);
  }

  const q = filter.query?.trim();
  if (q) {
    // If query looks like a commit hash (4-40 hex chars), check if it resolves directly
    if (/^[0-9a-fA-F]{4,40}$/.test(q)) {
      const check = await runGit(filter.repoPath, ['rev-parse', '--verify', `${q}^{commit}`], {
        logToConsole: false,
      });
      if (check.exitCode === 0 && check.stdout.trim()) {
        // Query a single commit by hash
        const singleRes = await runGit(
          filter.repoPath,
          ['log', '-1', `--pretty=format:${recSep}${format}`, check.stdout.trim()],
          { logToConsole: false }
        );
        const parsed = parseLogOutput(singleRes.stdout);
        return { commits: parsed, hasMore: false };
      }
    }
    args.push('--regexp-ignore-case', `--grep=${q}`);
  }

  if (filter.pathFilter && filter.pathFilter.trim()) {
    args.push('--', filter.pathFilter.trim());
  }

  const res = await runGit(filter.repoPath, args, { logToConsole: false });
  const parsed = parseLogOutput(res.stdout);
  const hasMore = parsed.length > limit;
  const commits = hasMore ? parsed.slice(0, limit) : parsed;

  return { commits, hasMore };
}

function parseLogOutput(stdout: string): GitCommit[] {
  const commits: GitCommit[] = [];
  const records = stdout.split('\x1e');

  for (const rec of records) {
    if (!rec.trim()) continue;
    const parts = rec.split('\x1f');
    if (parts.length < 10) continue;

    const [
      hash,
      shortHash,
      parentsStr,
      authorName,
      authorEmail,
      authorDate,
      authorTsStr,
      committerName,
      committerDate,
      subject,
      body,
      refsStr,
    ] = parts;

    const parents = parentsStr ? parentsStr.trim().split(/\s+/).filter(Boolean) : [];
    const refs = refsStr
      ? refsStr
          .split(',')
          .map((r) => r.trim())
          .filter(Boolean)
      : [];

    commits.push({
      hash: hash.trim(),
      shortHash: shortHash.trim(),
      parents,
      authorName: authorName || '',
      authorEmail: authorEmail || '',
      authorDate: authorDate || '',
      authorTimestamp: Number(authorTsStr) || 0,
      committerName: committerName || '',
      committerDate: committerDate || '',
      subject: subject || '',
      body: (body || '').trim(),
      refs,
    });
  }

  return commits;
}

export async function getCommitFiles(repoPath: string, hash: string): Promise<GitChangedFile[]> {
  const res = await runGit(
    repoPath,
    ['show', '--name-status', '--format=', '-m', '--first-parent', hash],
    { logToConsole: false }
  );

  const files: GitChangedFile[] = [];
  const seen = new Set<string>();

  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cols = line.split('\t');
    if (cols.length < 2) continue;
    const rawStatus = cols[0].trim();
    const code = rawStatus[0] as GitChangedFile['status'];

    if ((code === 'R' || code === 'C') && cols.length >= 3) {
      const oldPath = cols[1];
      const newPath = cols[2];
      if (!seen.has(newPath)) {
        seen.add(newPath);
        files.push({ status: code, oldPath, path: newPath });
      }
    } else {
      const filePath = cols[1];
      if (!seen.has(filePath)) {
        seen.add(filePath);
        files.push({
          status: ['A', 'M', 'D', 'R', 'C', 'U'].includes(code) ? code : 'M',
          path: filePath,
        });
      }
    }
  }

  return files;
}

export async function getCommitFileDiff(
  repoPath: string,
  hash: string,
  filePath: string,
  oldPath?: string
): Promise<string> {
  const pathArgs = oldPath ? [oldPath, filePath] : [filePath];
  const res = await runGit(
    repoPath,
    ['show', '--format=', '-m', '--first-parent', '--unified=3', hash, '--', ...pathArgs],
    { logToConsole: false }
  );
  return res.stdout;
}

export async function getStatus(repoPath: string): Promise<GitChangedFile[]> {
  // Use -z (NUL-terminated) so filenames with spaces/Unicode are never quoted or escaped
  const res = await runGit(repoPath, ['status', '--porcelain=v1', '-uall', '-z'], {
    logToConsole: false,
  });

  const files: GitChangedFile[] = [];
  const entries = res.stdout.split('\0');

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3);
    let oldPath: string | undefined;

    // In -z mode, rename/copy entries are followed by an extra NUL-separated orig_path
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      oldPath = entries[++i];
    }

    let status: GitChangedFile['status'] = 'M';
    if (x === '?' && y === '?') status = '?';
    else if (x === 'A' || y === 'A') status = 'A';
    else if (x === 'D' || y === 'D') status = 'D';
    else if (x === 'R' || y === 'R') status = 'R';
    else if (x === 'U' || y === 'U') status = 'U';
    else status = 'M';

    files.push({
      path: filePath,
      oldPath,
      status,
      indexStatus: x,
      workTreeStatus: y,
      staged: x !== ' ' && x !== '?',
    });
  }

  return files;
}

export async function getWorkingDiff(
  repoPath: string,
  filePath: string,
  staged: boolean,
  status?: string
): Promise<string> {
  if (status === '?') {
    // Synthesize unified diff for untracked file
    try {
      const fullPath = path.join(repoPath, filePath);
      const stat = await fs.stat(fullPath);
      if (stat.size > 1024 * 1024) {
        return `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,1 @@\n+[File too large to preview diff: ${(stat.size / 1024 / 1024).toFixed(2)} MB]`;
      }
      const buf = await fs.readFile(fullPath);
      for (let i = 0; i < Math.min(buf.length, 4096); i++) {
        if (buf[i] === 0) {
          return `--- /dev/null\n+++ b/${filePath}\nBinary file (untracked)`;
        }
      }
      const lines = buf.toString('utf8').split(/\r?\n/);
      const body = lines.map((l) => `+${l}`).join('\n');
      return `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@\n${body}`;
    } catch (err: any) {
      return `Failed to read untracked file: ${err?.message || String(err)}`;
    }
  }

  const args = staged
    ? ['diff', '--cached', '--unified=3', '--', filePath]
    : ['diff', '--unified=3', '--', filePath];

  const res = await runGit(repoPath, args, { logToConsole: false });
  if (!res.stdout.trim() && !staged) {
    // Fallback to cached diff if file is only staged
    const cachedRes = await runGit(repoPath, ['diff', '--cached', '--unified=3', '--', filePath], {
      logToConsole: false,
    });
    return cachedRes.stdout;
  }
  return res.stdout;
}

export async function stageFiles(repoPath: string, files: string[]) {
  if (!files.length) return { ok: true };
  const res = await runGit(repoPath, ['add', '--', ...files]);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function unstageFiles(repoPath: string, files: string[]) {
  if (!files.length) return { ok: true };
  const res = await runGit(repoPath, ['reset', 'HEAD', '--', ...files]);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function discardFiles(repoPath: string, files: string[]) {
  if (!files.length) return { ok: true };
  const statusList = await getStatus(repoPath);
  const statusMap = new Map(statusList.map((f) => [f.path, f]));

  const tracked: string[] = [];
  const untracked: string[] = [];

  for (const f of files) {
    const info = statusMap.get(f);
    if (info?.status === '?') {
      untracked.push(f);
    } else {
      tracked.push(f);
    }
  }

  if (tracked.length > 0) {
    const r1 = await runGit(repoPath, ['checkout', 'HEAD', '--', ...tracked]);
    if (r1.exitCode !== 0) {
      // Fallback if repo has no HEAD commit yet
      const r2 = await runGit(repoPath, ['checkout', '--', ...tracked]);
      if (r2.exitCode !== 0) return { ok: false, error: r2.stderr || r1.stderr };
    }
  }

  if (untracked.length > 0) {
    const r3 = await runGit(repoPath, ['clean', '-fd', '--', ...untracked]);
    if (r3.exitCode !== 0) return { ok: false, error: r3.stderr || r3.stdout };
  }

  return { ok: true };
}

export async function commitFiles(
  repoPath: string,
  message: string,
  files: string[],
  amend = false
) {
  if (!message.trim()) {
    return { ok: false, error: '提交信息不能为空' };
  }
  if (files.length > 0) {
    const stageRes = await stageFiles(repoPath, files);
    if (!stageRes.ok) return stageRes;
  }

  const args = ['commit', '-m', message];
  if (amend) args.push('--amend');
  if (files.length > 0) {
    args.push('--only', '--', ...files);
  }

  const res = await runGit(repoPath, args);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function checkout(repoPath: string, target: string, createBranch?: string) {
  const args = createBranch
    ? ['checkout', '-b', createBranch, target]
    : ['checkout', target];
  const res = await runGit(repoPath, args);
  if (res.exitCode === 0) return { ok: true };

  // If creating a local branch from remote failed because local branch already exists, switch to it
  if (createBranch && /already exists/i.test(res.stderr)) {
    const fallback = await runGit(repoPath, ['checkout', createBranch]);
    return fallback.exitCode === 0
      ? { ok: true }
      : { ok: false, error: fallback.stderr || fallback.stdout };
  }

  return { ok: false, error: res.stderr || res.stdout };
}

export async function smartCheckout(repoPath: string, target: string, createBranch?: string) {
  const stashMsg = `Smart Checkout auto-stash -> ${createBranch || target}`;
  const stashRes = await runGit(repoPath, ['stash', 'push', '-u', '-m', stashMsg]);
  if (stashRes.exitCode !== 0) {
    return { ok: false, error: `自动暂存失败: ${stashRes.stderr || stashRes.stdout}` };
  }
  const createdStash = !/No local changes to save/i.test(stashRes.stdout);

  const coRes = await checkout(repoPath, target, createBranch);
  if (!coRes.ok) {
    // Restore stash if checkout still failed
    if (createdStash) {
      await runGit(repoPath, ['stash', 'pop']);
    }
    return coRes;
  }

  if (createdStash) {
    const popRes = await runGit(repoPath, ['stash', 'pop']);
    if (popRes.exitCode !== 0) {
      return {
        ok: true,
        warning: '已切换分支，但自动恢复暂存改动时存在冲突，原改动仍保留在 Shelf (Stash) 中。',
      };
    }
  }

  return { ok: true };
}

export async function mergeBranch(repoPath: string, branch: string) {
  const res = await runGit(repoPath, ['merge', branch]);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function deleteBranch(repoPath: string, branch: string, force = false) {
  const res = await runGit(repoPath, ['branch', force ? '-D' : '-d', branch]);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function cherryPick(repoPath: string, hash: string) {
  const res = await runGit(repoPath, ['cherry-pick', hash]);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function revertCommit(repoPath: string, hash: string) {
  const res = await runGit(repoPath, ['revert', '--no-edit', hash]);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function resetToCommit(repoPath: string, hash: string, mode: 'soft' | 'mixed' | 'hard') {
  const res = await runGit(repoPath, ['reset', `--${mode}`, hash]);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function fetchRepo(repoPath: string) {
  const res = await runGit(repoPath, ['fetch', '--all', '--prune']);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

const lastBgFetch = new Map<string, number>();
const BG_FETCH_COOLDOWN_MS = 180_000; // 3 minutes per repo

export function backgroundFetchRepo(repoPath: string): Promise<{ fetched: boolean; changed: boolean }> {
  const key = repoPath.toLowerCase();
  const now = Date.now();
  if (now - (lastBgFetch.get(key) || 0) < BG_FETCH_COOLDOWN_MS) {
    return Promise.resolve({ fetched: false, changed: false });
  }
  lastBgFetch.set(key, now);

  return new Promise((resolve) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=false', 'fetch', '--all', '--prune'],
      {
        cwd: repoPath,
        windowsHide: true,
        timeout: 12000,
        encoding: 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (err, stdout, stderr) => {
        if (err) {
          resolve({ fetched: false, changed: false });
          return;
        }
        // git fetch prints updated refs to stderr when anything changed
        const changed = Boolean((stdout + stderr).trim());
        resolve({ fetched: true, changed });
      }
    );
  });
}

export async function pullRepo(repoPath: string) {
  const res = await runGit(repoPath, ['pull']);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

function extractMrUrlFromOutput(output: string): string | undefined {
  const match = output.match(/https?:\/\/[^\s]+(?:merge_requests\/new|pull\/new|compare\/)[^\s]*/i);
  return match ? match[0].replace(/[.,;)>]+$/, '') : undefined;
}

function remoteUrlToWebBase(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;
  // https://host/group/repo.git or http://ip:port/group/repo.git
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/\.git$/i, '').replace(/\/+$/, '');
  }
  // git@host:group/repo.git
  const sshMatch = trimmed.match(/^git@([^:]+):(.+?)(?:\.git)?$/i);
  if (sshMatch) {
    return `https://${sshMatch[1]}/${sshMatch[2].replace(/\/+$/, '')}`;
  }
  // ssh://git@host:port/group/repo.git
  const sshUrlMatch = trimmed.match(/^ssh:\/\/(?:[^@]+@)?([^/]+)\/(.+?)(?:\.git)?$/i);
  if (sshUrlMatch) {
    return `http://${sshUrlMatch[1]}/${sshUrlMatch[2].replace(/\/+$/, '')}`;
  }
  return null;
}

export async function getCreateMrUrl(repoPath: string, branchName?: string): Promise<string | null> {
  let br = branchName;
  if (!br) {
    const cur = await runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'], { logToConsole: false });
    br = cur.stdout.trim();
  }
  const originRes = await runGit(repoPath, ['remote', 'get-url', 'origin'], { logToConsole: false });
  const base = remoteUrlToWebBase(originRes.stdout);
  if (!base) return null;

  if (/github\.com/i.test(base)) {
    return br ? `${base}/compare/${encodeURIComponent(br)}?expand=1` : `${base}/pulls`;
  }
  // Default: GitLab (including self-hosted http://192.168.x.x:8089/...)
  if (br) {
    return `${base}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${encodeURIComponent(br)}`;
  }
  return `${base}/-/merge_requests/new`;
}

export async function pushRepo(repoPath: string) {
  const res = await runGit(repoPath, ['push']);
  if (res.exitCode !== 0) {
    return { ok: false, error: res.stderr || res.stdout };
  }
  const mrUrl = extractMrUrlFromOutput(`${res.stdout}\n${res.stderr}`) || (await getCreateMrUrl(repoPath)) || undefined;
  return { ok: true, mrUrl };
}

export async function updateBranch(
  repoPath: string,
  branch: { name: string; fullName: string; isRemote: boolean; remoteName?: string; isCurrent: boolean; upstream?: string }
) {
  if (branch.isCurrent) {
    return pullRepo(repoPath);
  }
  if (branch.isRemote) {
    const remote = branch.remoteName || 'origin';
    const res = await runGit(repoPath, ['pull', remote, branch.name]);
    return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
  }
  // Non-current local branch: fast-forward update from upstream without switching branches
  if (branch.upstream && branch.upstream.includes('/')) {
    const idx = branch.upstream.indexOf('/');
    const remote = branch.upstream.slice(0, idx);
    const remoteBranch = branch.upstream.slice(idx + 1);
    const res = await runGit(repoPath, ['fetch', remote, `${remoteBranch}:${branch.name}`]);
    return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
  }
  const res = await runGit(repoPath, ['fetch', 'origin', `${branch.name}:${branch.name}`]);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function pushBranch(
  repoPath: string,
  branch: { name: string; fullName: string; isCurrent: boolean; upstream?: string }
) {
  if (branch.isCurrent && branch.upstream) {
    return pushRepo(repoPath);
  }
  const remote = branch.upstream && branch.upstream.includes('/')
    ? branch.upstream.slice(0, branch.upstream.indexOf('/'))
    : 'origin';
  const args = branch.upstream
    ? ['push', remote, `${branch.name}:${branch.name}`]
    : ['push', '-u', remote, branch.name];
  const res = await runGit(repoPath, args);
  if (res.exitCode !== 0) {
    return { ok: false, error: res.stderr || res.stdout };
  }
  const mrUrl =
    extractMrUrlFromOutput(`${res.stdout}\n${res.stderr}`) ||
    (await getCreateMrUrl(repoPath, branch.name)) ||
    undefined;
  return { ok: true, mrUrl };
}

export async function getStashes(repoPath: string): Promise<GitStash[]> {
  const sep = '\x1f';
  const res = await runGit(
    repoPath,
    ['stash', 'list', `--pretty=format:%gd${sep}%H${sep}%ci${sep}%gs`],
    { logToConsole: false }
  );

  const stashes: GitStash[] = [];
  let idx = 0;
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [ref, hash, date, message] = line.split(sep);
    stashes.push({
      index: idx++,
      ref: ref || `stash@{${idx - 1}}`,
      hash: hash || '',
      date: date || '',
      message: message || '',
    });
  }
  return stashes;
}

export async function stashPush(repoPath: string, message?: string, includeUntracked = true) {
  const args = ['stash', 'push'];
  if (includeUntracked) args.push('-u');
  if (message && message.trim()) {
    args.push('-m', message.trim());
  }
  const res = await runGit(repoPath, args);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function getStashFiles(repoPath: string, ref: string): Promise<GitChangedFile[]> {
  const res = await runGit(repoPath, ['stash', 'show', '--name-status', '--include-untracked', ref], {
    logToConsole: false,
  });
  const files: GitChangedFile[] = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cols = line.split('\t');
    if (cols.length < 2) continue;
    const code = cols[0][0] as GitChangedFile['status'];
    files.push({
      status: ['A', 'M', 'D', 'R', 'C', 'U'].includes(code) ? code : 'M',
      path: cols[cols.length - 1],
    });
  }
  return files;
}

export async function getStashDiff(repoPath: string, ref: string, filePath: string): Promise<string> {
  // First try diff between stash parent and stash commit (works reliably for tracked changes)
  const res = await runGit(
    repoPath,
    ['diff', '--unified=3', `${ref}^1`, ref, '--', filePath],
    { logToConsole: false }
  );
  if (res.stdout.trim()) return res.stdout;

  // Fallback for untracked files stored in stash's 3rd parent (^3)
  const untrackedRes = await runGit(repoPath, ['show', `${ref}^3:${filePath}`], {
    logToConsole: false,
  });
  if (untrackedRes.exitCode === 0 && untrackedRes.stdout) {
    const lines = untrackedRes.stdout.split(/\r?\n/);
    return `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@\n${lines
      .map((l) => `+${l}`)
      .join('\n')}`;
  }

  // Final fallback
  const fallback = await runGit(repoPath, ['stash', 'show', '-p', ref], { logToConsole: false });
  return fallback.stdout;
}

export async function stashApply(repoPath: string, ref: string, pop = false) {
  const res = await runGit(repoPath, ['stash', pop ? 'pop' : 'apply', ref]);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function stashDrop(repoPath: string, ref: string) {
  const res = await runGit(repoPath, ['stash', 'drop', ref]);
  return res.exitCode === 0 ? { ok: true } : { ok: false, error: res.stderr || res.stdout };
}

export async function getConflictFile(repoPath: string, filePath: string): Promise<{ content: string; error?: string }> {
  try {
    const full = path.join(repoPath, filePath);
    const content = await fs.readFile(full, 'utf8');
    return { content };
  } catch (err: any) {
    return { content: '', error: err?.message || String(err) };
  }
}

export async function resolveConflictFile(
  repoPath: string,
  filePath: string,
  resolvedContent: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const full = path.join(repoPath, filePath);
    await fs.writeFile(full, resolvedContent, 'utf8');
    const stageRes = await runGit(repoPath, ['add', '--', filePath]);
    return stageRes.exitCode === 0
      ? { ok: true }
      : { ok: false, error: stageRes.stderr || stageRes.stdout };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}
