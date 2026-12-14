import { execFile } from 'child_process';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import type { ContentSearchMatch, FileReadResult, FsEntry } from '../src/types/ipc';

const SKIP_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  '.idea',
  '.vscode',
  'target',
  'dist',
  'dist-electron',
  'build',
  'out',
  '.next',
  '.nuxt',
  '__pycache__',
  '.venv',
  'venv',
  '.gradle',
  '.cache',
  'coverage',
  'vendor',
  'Pods',
]);

const MAX_READ_SIZE = 5 * 1024 * 1024; // 5MB cap for lightweight viewing/editing

function shouldSkipDir(name: string): boolean {
  if (SKIP_SCAN_DIRS.has(name)) return true;
  const lower = name.toLowerCase();
  if (lower.startsWith('.venv') || lower.startsWith('venv') || lower === 'site-packages') return true;
  if (lower.startsWith('.playwright') || lower.startsWith('.pytest') || lower.startsWith('.mypy')) return true;
  if (lower.startsWith('.codex') || lower.startsWith('.chrome')) return true;
  return false;
}

export async function isGitRepository(dirPath: string): Promise<boolean> {
  try {
    await fs.access(path.join(dirPath, '.git'));
    return true;
  } catch {
    return false;
  }
}

export async function scanGitRepoPaths(rootPath: string, maxDepth = 3): Promise<string[]> {
  const repos: string[] = [];

  async function walk(current: string, depth: number) {
    if (await isGitRepository(current)) {
      repos.push(current);
      // Do not descend into nested repos if depth >= 1 unless submodules; stop here to keep scan ultra-fast
      if (depth > 0) return;
    }
    if (depth >= maxDepth) return;

    let entries: fsSync.Dirent[];
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }

    const subdirs = entries.filter(
      (e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_SCAN_DIRS.has(e.name)
    );

    await Promise.all(
      subdirs.map((d) => walk(path.join(current, d.name), depth + 1))
    );
  }

  await walk(rootPath, 0);
  repos.sort((a, b) => a.localeCompare(b));
  return repos;
}

export async function readDirectory(dirPath: string): Promise<FsEntry[]> {
  const dirents = await fs.readdir(dirPath, { withFileTypes: true });
  const results: FsEntry[] = [];

  for (const d of dirents) {
    if (d.name === '.git') continue;
    const fullPath = path.join(dirPath, d.name);
    const isDir = d.isDirectory();
    let isGitRepo = false;
    if (isDir) {
      try {
        await fs.access(path.join(fullPath, '.git'));
        isGitRepo = true;
      } catch {
        isGitRepo = false;
      }
    }
    results.push({
      name: d.name,
      path: fullPath,
      isDirectory: isDir,
      isGitRepo,
      ext: isDir ? undefined : path.extname(d.name).toLowerCase(),
    });
  }

  results.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return results;
}

export async function readFileContent(filePath: string): Promise<FileReadResult> {
  const stat = await fs.stat(filePath);
  if (stat.size > MAX_READ_SIZE) {
    return {
      path: filePath,
      content: '',
      isBinary: false,
      tooLarge: true,
      size: stat.size,
      lineEnding: 'LF',
    };
  }

  const buffer = await fs.readFile(filePath);
  // Check first 8KB for null bytes to detect binary
  const probeLen = Math.min(buffer.length, 8192);
  let isBinary = false;
  for (let i = 0; i < probeLen; i++) {
    if (buffer[i] === 0) {
      isBinary = true;
      break;
    }
  }

  if (isBinary) {
    return {
      path: filePath,
      content: '',
      isBinary: true,
      tooLarge: false,
      size: stat.size,
      lineEnding: 'LF',
    };
  }

  const content = buffer.toString('utf8');
  const lineEnding = content.includes('\r\n') ? 'CRLF' : 'LF';

  return {
    path: filePath,
    content,
    isBinary: false,
    tooLarge: false,
    size: stat.size,
    lineEnding,
  };
}

export async function writeFileContent(filePath: string, content: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await fs.writeFile(filePath, content, 'utf8');
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

interface IndexedEntry {
  name: string;
  lowerName: string;
  path: string;
  isDirectory: boolean;
  isGitRepo?: boolean;
  ext?: string;
}

const fileIndexCache = new Map<string, { builtAt: number; entries: IndexedEntry[] }>();
const INDEX_TTL_MS = 90_000;

export function invalidateFileIndex(rootPath?: string) {
  if (rootPath) {
    fileIndexCache.delete(rootPath.toLowerCase());
  } else {
    fileIndexCache.clear();
  }
}

function listRepoFilesFast(repoPath: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      {
        cwd: repoPath,
        maxBuffer: 25 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
        timeout: 4000,
      },
      (_err, stdout) => {
        if (!stdout) {
          resolve([]);
          return;
        }
        resolve(stdout.split('\0').filter(Boolean));
      }
    );
  });
}

export async function buildWorkspaceIndex(rootPath: string): Promise<IndexedEntry[]> {
  const key = rootPath.toLowerCase();
  const cached = fileIndexCache.get(key);
  if (cached && Date.now() - cached.builtAt < INDEX_TTL_MS) {
    return cached.entries;
  }

  const seen = new Set<string>();
  const result: IndexedEntry[] = [];

  const addEntry = (fullPath: string, isDirectory: boolean, isGitRepo = false) => {
    const lk = fullPath.toLowerCase();
    if (seen.has(lk)) return;
    seen.add(lk);
    const name = path.basename(fullPath);
    if (!name || name === '.git') return;
    result.push({
      name,
      lowerName: name.toLowerCase(),
      path: fullPath,
      isDirectory,
      isGitRepo,
      ext: isDirectory ? undefined : path.extname(name).toLowerCase(),
    });
  };

  // 1. Add immediate top-level entries
  try {
    const topDirents = await fs.readdir(rootPath, { withFileTypes: true });
    for (const d of topDirents) {
      if (d.name === '.git' || shouldSkipDir(d.name)) continue;
      addEntry(path.join(rootPath, d.name), d.isDirectory());
    }
  } catch {
    // ignore
  }

  // 2. Discover Git repos and list all tracked + non-ignored files in parallel via native C `git ls-files`
  const repos = await scanGitRepoPaths(rootPath, 2);
  const repoSet = new Set(repos.map((r) => r.toLowerCase()));

  await Promise.all(
    repos.map(async (repoPath) => {
      addEntry(repoPath, true, true);
      const relFiles = await listRepoFilesFast(repoPath);
      const sep = path.sep;
      for (const rel of relFiles) {
        const normalizedRel = rel.replace(/\//g, sep);
        const fullFile = path.join(repoPath, normalizedRel);
        addEntry(fullFile, false);

        // Derive intermediate directories in memory (zero disk syscalls!)
        let dir = path.dirname(fullFile);
        while (dir.length > repoPath.length && !seen.has(dir.toLowerCase())) {
          addEntry(dir, true);
          const parent = path.dirname(dir);
          if (parent === dir) break;
          dir = parent;
        }
      }
    })
  );

  // 3. Shallow scan for non-git top-level folders (depth <= 4, skipping dot/heavy dirs)
  try {
    const topDirents = await fs.readdir(rootPath, { withFileTypes: true });
    const nonGitDirs = topDirents
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !shouldSkipDir(d.name))
      .map((d) => path.join(rootPath, d.name))
      .filter((p) => !repoSet.has(p.toLowerCase()));

    const walkShallow = async (dir: string, depth: number) => {
      if (depth > 4 || result.length > 40000) return;
      let dirents: fsSync.Dirent[];
      try {
        dirents = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const d of dirents) {
        if (d.name.startsWith('.') || shouldSkipDir(d.name)) continue;
        const fp = path.join(dir, d.name);
        if (repoSet.has(fp.toLowerCase())) continue;
        addEntry(fp, d.isDirectory());
        if (d.isDirectory()) {
          await walkShallow(fp, depth + 1);
        }
      }
    };

    await Promise.all(nonGitDirs.map((d) => walkShallow(d, 1)));
  } catch {
    // ignore
  }

  fileIndexCache.set(key, { builtAt: Date.now(), entries: result });
  return result;
}

function fuzzyScore(lowerName: string, lowerQ: string, tokens: string[]): number {
  // 1. Exact substring match (highest priority)
  const subIdx = lowerName.indexOf(lowerQ);
  if (subIdx !== -1) {
    return subIdx === 0 ? 1000 : 700 - Math.min(subIdx, 200);
  }

  // 2. Multi-keyword space-separated match (e.g. "城运 2026")
  if (tokens.length > 1 && tokens.every((t) => lowerName.includes(t))) {
    return 500;
  }

  // 3. Fuzzy subsequence match (characters appear in order, e.g. "城运原型" -> "城运二期新版原型")
  let qi = 0;
  let consecutive = 0;
  let bonus = 0;
  for (let ni = 0; ni < lowerName.length && qi < lowerQ.length; ni++) {
    if (lowerName[ni] === lowerQ[qi]) {
      qi++;
      consecutive++;
      bonus += consecutive * 5;
    } else {
      consecutive = 0;
    }
  }
  if (qi === lowerQ.length) {
    return 200 + Math.min(bonus, 250) - Math.min(lowerName.length, 100);
  }

  return 0;
}

export async function searchWorkspaceFiles(rootPath: string, query: string, maxResults = 120): Promise<FsEntry[]> {
  const q = query.trim();
  if (!q) return [];

  const entries = await buildWorkspaceIndex(rootPath);
  const lowerQ = q.toLowerCase();
  const tokens = lowerQ.split(/\s+/).filter(Boolean);

  const scored: { entry: FsEntry; score: number }[] = [];
  for (const item of entries) {
    const score = fuzzyScore(item.lowerName, lowerQ, tokens);
    if (score > 0) {
      scored.push({
        entry: {
          name: item.name,
          path: item.path,
          isDirectory: item.isDirectory,
          isGitRepo: item.isGitRepo,
          ext: item.ext,
        },
        score: score + (item.isDirectory ? 30 : 0),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name));
  return scored.slice(0, maxResults).map((s) => s.entry);
}

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.svg',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar', '.jar', '.war', '.class',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.dat', '.db', '.sqlite',
  '.woff', '.woff2', '.ttf', '.eot', '.mp3', '.mp4', '.avi', '.mov',
  '.xlsx', '.xls', '.docx', '.doc', '.pptx', '.ppt', '.pyc', '.o', '.a',
]);

// Parses user-entered file type mask like "java, xml", "*.java *.xml", ".ts,.vue"
// into git grep glob pathspecs and extension list.
function parseFileMask(fileMask?: string): { pathspecs: string[]; exts: string[] } {
  if (!fileMask || !fileMask.trim()) return { pathspecs: [], exts: [] };
  const tokens = fileMask
    .split(/[,;，；\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const pathspecs: string[] = [];
  const exts: string[] = [];

  for (const tok of tokens) {
    if (tok.includes('*') || tok.includes('?')) {
      const normalized = tok.startsWith('**/') ? tok : `**/${tok}`;
      pathspecs.push(`:(glob)${normalized}`);
      const m = tok.match(/(\.[a-zA-Z0-9_-]+)$/);
      if (m) exts.push(m[1].toLowerCase());
    } else {
      const ext = tok.startsWith('.') ? tok.toLowerCase() : `.${tok.toLowerCase()}`;
      exts.push(ext);
      pathspecs.push(`:(glob)**/*${ext}`);
    }
  }

  return { pathspecs, exts };
}

function runGitGrep(
  repoPath: string,
  baseRoot: string,
  query: string,
  caseSensitive: boolean,
  maxResults: number,
  pathspecs: string[]
): Promise<{ matches: ContentSearchMatch[]; truncated: boolean }> {
  return new Promise((resolve) => {
    const args = [
      '-c',
      'core.quotepath=false',
      'grep',
      '-n',
      '-I',
      '--fixed-strings',
      '--no-color',
    ];
    if (!caseSensitive) args.push('-i');
    args.push('-e', query);
    if (pathspecs.length > 0) {
      args.push('--', ...pathspecs);
    }

    execFile(
      'git',
      args,
      {
        cwd: repoPath,
        maxBuffer: 15 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
        timeout: 4000,
      },
      (_err, stdout) => {
        const matches: ContentSearchMatch[] = [];
        let truncated = false;
        if (!stdout) {
          resolve({ matches, truncated });
          return;
        }

        const needle = caseSensitive ? query : query.toLowerCase();
        const lines = stdout.split(/\r?\n/);
        for (const raw of lines) {
          if (!raw) continue;
          // Format: <relFile>:<lineNo>:<lineText>
          const firstColon = raw.indexOf(':');
          if (firstColon <= 0) continue;
          const secondColon = raw.indexOf(':', firstColon + 1);
          if (secondColon <= firstColon) continue;

          const relInRepo = raw.slice(0, firstColon);
          const lineNo = parseInt(raw.slice(firstColon + 1, secondColon), 10);
          if (!lineNo) continue;
          const lineText = raw.slice(secondColon + 1);
          const fullPath = path.join(repoPath, relInRepo);
          const relFromBase = path.relative(baseRoot, fullPath);
          const cmp = caseSensitive ? lineText : lineText.toLowerCase();
          const colIdx = cmp.indexOf(needle);

          matches.push({
            filePath: fullPath,
            relativePath: relFromBase || relInRepo,
            line: lineNo,
            column: colIdx >= 0 ? colIdx + 1 : 1,
            lineText: lineText.trim().slice(0, 220),
          });

          if (matches.length >= maxResults) {
            truncated = true;
            break;
          }
        }
        resolve({ matches, truncated });
      }
    );
  });
}

export async function searchContentInFiles(
  searchRoot: string,
  query: string,
  options?: { caseSensitive?: boolean; maxResults?: number; fileMask?: string }
): Promise<{ matches: ContentSearchMatch[]; truncated: boolean }> {
  const rawQuery = query.trim();
  if (!rawQuery) return { matches: [], truncated: false };

  const caseSensitive = Boolean(options?.caseSensitive);
  const maxResults = options?.maxResults ?? 200;
  const { pathspecs, exts } = parseFileMask(options?.fileMask);
  const extSet = exts.length > 0 ? new Set(exts) : null;

  // Fast path 1: searchRoot itself is a Git repo -> native C multi-threaded `git grep` (<50ms!)
  if (await isGitRepository(searchRoot)) {
    return runGitGrep(searchRoot, searchRoot, rawQuery, caseSensitive, maxResults, pathspecs);
  }

  // Fast path 2: searchRoot is a multi-repo parent folder -> run `git grep` in parallel across child repos!
  const childRepos = await scanGitRepoPaths(searchRoot, 2);
  if (childRepos.length > 0) {
    const perRepoLimit = Math.max(40, Math.ceil(maxResults / childRepos.length) + 20);
    const results = await Promise.all(
      childRepos.map((rp) => runGitGrep(rp, searchRoot, rawQuery, caseSensitive, perRepoLimit, pathspecs))
    );
    const merged: ContentSearchMatch[] = [];
    let truncated = false;
    for (const r of results) {
      if (r.truncated) truncated = true;
      for (const m of r.matches) {
        merged.push(m);
        if (merged.length >= maxResults) {
          truncated = true;
          return { matches: merged, truncated };
        }
      }
    }
    return { matches: merged, truncated };
  }

  // Fallback for non-Git folders: bounded-time Node scan skipping dot/venv/heavy folders
  const needle = caseSensitive ? rawQuery : rawQuery.toLowerCase();
  const matches: ContentSearchMatch[] = [];
  let truncated = false;
  const deadline = Date.now() + 2500;

  async function walk(dir: string, depth: number) {
    if (matches.length >= maxResults || depth > 8 || Date.now() > deadline) {
      truncated = true;
      return;
    }

    let entries: fsSync.Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const d of entries) {
      if (matches.length >= maxResults || Date.now() > deadline) {
        truncated = true;
        return;
      }
      if (d.name.startsWith('.') || shouldSkipDir(d.name)) continue;

      const fullPath = path.join(dir, d.name);
      if (d.isDirectory()) {
        await walk(fullPath, depth + 1);
      } else {
        const ext = path.extname(d.name).toLowerCase();
        if (BINARY_EXTS.has(ext)) continue;
        if (extSet && !extSet.has(ext)) continue;

        try {
          const stat = await fs.stat(fullPath);
          if (stat.size === 0 || stat.size > 512 * 1024) continue;

          const buf = await fs.readFile(fullPath);
          let isBin = false;
          for (let i = 0; i < Math.min(buf.length, 512); i++) {
            if (buf[i] === 0) {
              isBin = true;
              break;
            }
          }
          if (isBin) continue;

          const text = buf.toString('utf8');
          const haystack = caseSensitive ? text : text.toLowerCase();
          if (!haystack.includes(needle)) continue;

          const lines = text.split(/\r?\n/);
          const relPath = path.relative(searchRoot, fullPath);

          for (let li = 0; li < lines.length; li++) {
            const line = lines[li];
            const cmpLine = caseSensitive ? line : line.toLowerCase();
            const colIdx = cmpLine.indexOf(needle);
            if (colIdx !== -1) {
              matches.push({
                filePath: fullPath,
                relativePath: relPath,
                line: li + 1,
                column: colIdx + 1,
                lineText: line.trim().slice(0, 220),
              });
              if (matches.length >= maxResults) {
                truncated = true;
                return;
              }
            }
          }
        } catch {
          // ignore unreadable files
        }
      }
    }
  }

  await walk(searchRoot, 0);
  return { matches, truncated };
}
