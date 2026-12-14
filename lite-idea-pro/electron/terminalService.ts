import { ChildProcess, execFile, execFileSync, spawn } from 'child_process';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';

export interface TerminalOutputEvent {
  id: string;
  data: string;
  stream: 'stdout' | 'stderr' | 'system';
}

export interface TerminalExitEvent {
  id: string;
  exitCode: number | null;
}

export interface TerminalCwdEvent {
  id: string;
  cwd: string;
  name: string;
}

interface TerminalSession {
  id: string;
  cwd: string;
  proc: ChildProcess;
}

const sessions = new Map<string, TerminalSession>();
let seq = 1;

type OutputListener = (ev: TerminalOutputEvent) => void;
type ExitListener = (ev: TerminalExitEvent) => void;
type CwdListener = (ev: TerminalCwdEvent) => void;

const outputListeners = new Set<OutputListener>();
const exitListeners = new Set<ExitListener>();
const cwdListeners = new Set<CwdListener>();

const CWD_MARKER = '__LITE_CWD__:';

export function onTerminalOutput(fn: OutputListener): () => void {
  outputListeners.add(fn);
  return () => outputListeners.delete(fn);
}

export function onTerminalExit(fn: ExitListener): () => void {
  exitListeners.add(fn);
  return () => exitListeners.delete(fn);
}

export function onTerminalCwd(fn: CwdListener): () => void {
  cwdListeners.add(fn);
  return () => cwdListeners.delete(fn);
}

function emitOutput(ev: TerminalOutputEvent) {
  for (const fn of outputListeners) fn(ev);
}

function emitExit(ev: TerminalExitEvent) {
  for (const fn of exitListeners) fn(ev);
}

function emitCwd(ev: TerminalCwdEvent) {
  for (const fn of cwdListeners) fn(ev);
}

function killProcessTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve());
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // ignore
        }
      }
      resolve();
    }
  });
}

let cachedGitBinDir: string | null | undefined = undefined;

function findGitBinDir(): string | null {
  if (cachedGitBinDir !== undefined) return cachedGitBinDir;
  if (process.platform !== 'win32') {
    cachedGitBinDir = null;
    return null;
  }
  try {
    const out = execFileSync('where.exe', ['git'], { windowsHide: true, encoding: 'utf8' });
    const gitExe = out.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
    if (gitExe) {
      // e.g. D:\soft\Worksoft\Git\cmd\git.exe -> D:\soft\Worksoft\Git\bin
      const gitRoot = path.dirname(path.dirname(gitExe));
      const binDir = path.join(gitRoot, 'bin');
      if (fsSync.existsSync(path.join(binDir, 'bash.exe'))) {
        cachedGitBinDir = binDir;
        return binDir;
      }
    }
  } catch {
    // ignore
  }
  cachedGitBinDir = null;
  return null;
}

function spawnShell(id: string, cwd: string): ChildProcess {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    FORCE_COLOR: '1',
    PYTHONIOENCODING: 'utf-8',
  };

  // Prepend Git's bin directory before System32 so `bash` invokes Git Bash instead of WSL bash.exe
  const gitBin = findGitBinDir();
  if (gitBin) {
    const curPath = env.PATH || env.Path || '';
    env.PATH = `${gitBin}${path.delimiter}${curPath}`;
    if (env.Path) env.Path = env.PATH;
  }

  const proc = spawn(
    'powershell.exe',
    [
      '-NoLogo',
      '-NoProfile',
      '-NoExit',
      '-Command',
      '-',
    ],
    {
      cwd,
      windowsHide: true,
      env,
    }
  );

  // Switch PowerShell console I/O to UTF-8 silently on startup
  proc.stdin?.write(
    'chcp 65001 > $null; [Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [System.Text.UTF8Encoding]::new($false)\r\n'
  );

  proc.stdout?.on('data', (chunk: Buffer) => {
    const raw = chunk.toString('utf8');
    if (raw.includes(CWD_MARKER)) {
      const lines = raw.split(/\r?\n/);
      const visible: string[] = [];
      for (const line of lines) {
        const idx = line.indexOf(CWD_MARKER);
        if (idx !== -1) {
          const newCwd = line.slice(idx + CWD_MARKER.length).trim();
          if (newCwd) {
            const s = sessions.get(id);
            if (s) s.cwd = newCwd;
            emitCwd({ id, cwd: newCwd, name: path.basename(newCwd) || newCwd });
          }
        } else {
          visible.push(line);
        }
      }
      const rest = visible.join('\n');
      if (rest.trim()) {
        emitOutput({ id, data: rest, stream: 'stdout' });
      }
      return;
    }
    emitOutput({ id, data: raw, stream: 'stdout' });
  });

  proc.stderr?.on('data', (chunk: Buffer) => {
    emitOutput({ id, data: chunk.toString('utf8'), stream: 'stderr' });
  });

  proc.on('exit', (code) => {
    const current = sessions.get(id);
    if (current && current.proc === proc) {
      sessions.delete(id);
      emitExit({ id, exitCode: code });
    }
  });

  return proc;
}

export function createTerminal(cwd: string): { id: string; cwd: string; name: string } {
  const id = `term-${seq++}`;
  const safeCwd = cwd || process.cwd();
  const proc = spawnShell(id, safeCwd);
  sessions.set(id, { id, cwd: safeCwd, proc });

  emitOutput({
    id,
    data: `PowerShell 终端已就绪 · 工作目录: ${safeCwd}\n`,
    stream: 'system',
  });

  return { id, cwd: safeCwd, name: path.basename(safeCwd) || 'Terminal' };
}

export function writeTerminal(id: string, command: string): { ok: boolean; error?: string } {
  const session = sessions.get(id);
  if (!session || !session.proc.stdin || session.proc.killed) {
    return { ok: false, error: '终端已退出，请重新打开' };
  }
  emitOutput({ id, data: `PS ${path.basename(session.cwd) || ''}> ${command}\n`, stream: 'system' });

  // Detect directory-changing commands (cd / Set-Location / pushd / popd / drive switch)
  // and emit the updated working directory right after
  const trimmed = command.trim();
  const mayChangeDir = /(^|[;&|]\s*)(cd|sl|chdir|set-location|pushd|popd)\b|^[a-zA-Z]:\s*$/i.test(trimmed);
  if (mayChangeDir) {
    session.proc.stdin.write(`${command}; Write-Host "${CWD_MARKER}$((Get-Location).Path)"\r\n`);
  } else {
    session.proc.stdin.write(`${command}\r\n`);
  }
  return { ok: true };
}

export async function interruptTerminal(id: string): Promise<{ ok: boolean }> {
  const session = sessions.get(id);
  if (!session) return { ok: false };

  const oldPid = session.proc.pid;
  const cwd = session.cwd;

  // Replace shell cleanly after killing running child process tree (e.g. vite / dev server)
  const freshProc = spawnShell(id, cwd);
  session.proc = freshProc;

  if (oldPid) {
    await killProcessTree(oldPid);
  }

  emitOutput({
    id,
    data: '\n^C 已终止当前运行中的进程并重置终端。\n',
    stream: 'system',
  });
  return { ok: true };
}

export async function closeTerminal(id: string): Promise<void> {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  if (session.proc.pid) {
    await killProcessTree(session.proc.pid);
  }
}

export async function closeAllTerminals(): Promise<void> {
  const all = Array.from(sessions.values());
  sessions.clear();
  await Promise.all(
    all.map((s) => (s.proc.pid ? killProcessTree(s.proc.pid) : Promise.resolve()))
  );
}

const COMMON_COMMANDS = [
  'cd', 'dir', 'ls', 'cls', 'clear', 'pwd', 'cat', 'echo', 'mkdir', 'rm', 'cp', 'mv',
  'git', 'npm', 'npx', 'pnpm', 'yarn', 'node', 'python', 'pip', 'pytest', 'uv', 'java', 'mvn', 'docker',
];

export async function completeTerminalInput(
  id: string,
  input: string
): Promise<{ prefixStart: number; candidates: string[] }> {
  const session = sessions.get(id);
  const cwd = session?.cwd || process.cwd();

  // Extract the last token (respecting an unclosed leading quote)
  const quoteMatch = input.match(/"([^"]*)$/);
  let prefixStart: number;
  let rawToken: string;
  let hadQuote = false;

  if (quoteMatch && quoteMatch.index !== undefined) {
    prefixStart = quoteMatch.index;
    rawToken = quoteMatch[1];
    hadQuote = true;
  } else {
    const lastSpace = input.lastIndexOf(' ');
    prefixStart = lastSpace + 1;
    rawToken = input.slice(prefixStart);
  }

  const beforeToken = input.slice(0, prefixStart).trim();
  const isFirstToken = beforeToken.length === 0 && !rawToken.includes('\\') && !rawToken.includes('/');
  const dirsOnly = /^(cd|sl|chdir|set-location|pushd)$/i.test(beforeToken);

  // Split rawToken into directory part and partial filename prefix
  const lastSep = Math.max(rawToken.lastIndexOf('\\'), rawToken.lastIndexOf('/'));
  const dirPart = lastSep >= 0 ? rawToken.slice(0, lastSep + 1) : '';
  const namePrefix = (lastSep >= 0 ? rawToken.slice(lastSep + 1) : rawToken).toLowerCase();

  const searchDir = dirPart ? path.resolve(cwd, dirPart) : cwd;
  const candidates: string[] = [];

  if (isFirstToken && namePrefix) {
    for (const cmd of COMMON_COMMANDS) {
      if (cmd.startsWith(namePrefix)) {
        candidates.push(cmd);
      }
    }
  }

  try {
    const dirents = await fs.readdir(searchDir, { withFileTypes: true });
    const matched = dirents
      .filter((d) => {
        if (dirsOnly && !d.isDirectory()) return false;
        if (!namePrefix) return !d.name.startsWith('.');
        return d.name.toLowerCase().startsWith(namePrefix);
      })
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      })
      .slice(0, 40);

    for (const d of matched) {
      const suffix = d.isDirectory() ? '\\' : '';
      const fullToken = `${dirPart}${d.name}${suffix}`;
      const needsQuote = hadQuote || fullToken.includes(' ');
      candidates.push(needsQuote ? `"${fullToken}"` : fullToken);
    }
  } catch {
    // ignore unreadable directory
  }

  return { prefixStart, candidates };
}
