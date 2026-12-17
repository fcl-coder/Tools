import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Layers,
  Moon,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { RepoInfo } from './types/ipc';
import { ProjectTree } from './components/ProjectTree';
import { CodeEditorPane, OFFICE_EXT_RE, OpenTab } from './components/CodeEditorPane';
import { DiffViewer } from './components/DiffViewer';
import { FindInFilesModal } from './components/FindInFilesModal';
import { MultiRepoDashboard } from './components/pro/MultiRepoDashboard';
import { AiSettingsModal } from './components/pro/AiSettingsModal';
import { GitTabId, GitToolWindow } from './components/git/GitToolWindow';

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface Toast {
  id: number;
  message: string;
  type: 'info' | 'success' | 'error';
  action?: ToastAction;
}

const LAST_WORKSPACE_KEY = 'lite-idea-git:lastWorkspace';
const HIDDEN_PATHS_PREFIX = 'lite-idea-git:hidden:';
const ORDER_PREFIX = 'lite-idea-git:order:';
const SESSION_PREFIX = 'lite-idea-git:session:';
const THEME_KEY = 'lite-idea-git:theme';

interface WorkspaceSession {
  activeRepoPath: string | null;
  gitTab: GitTabId;
  gitMaximized: boolean;
  sidebarWidth: number;
  gitHeight: number;
  openFilePaths: string[];
  activeFilePath: string | null;
}

function loadSession(root: string): Partial<WorkspaceSession> {
  try {
    const raw = localStorage.getItem(SESSION_PREFIX + root.toLowerCase());
    return raw ? (JSON.parse(raw) as Partial<WorkspaceSession>) : {};
  } catch {
    return {};
  }
}

function saveSession(root: string, session: WorkspaceSession) {
  try {
    localStorage.setItem(SESSION_PREFIX + root.toLowerCase(), JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

function loadOrderList(root: string): string[] {
  try {
    const raw = localStorage.getItem(ORDER_PREFIX + root.toLowerCase());
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveOrderList(root: string, list: string[]) {
  localStorage.setItem(ORDER_PREFIX + root.toLowerCase(), JSON.stringify(list));
}

function loadHiddenSet(root: string): Set<string> {
  try {
    const raw = localStorage.getItem(HIDDEN_PATHS_PREFIX + root.toLowerCase());
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map((s: string) => s.toLowerCase())) : new Set();
  } catch {
    return new Set();
  }
}

function saveHiddenSet(root: string, set: Set<string>) {
  localStorage.setItem(HIDDEN_PATHS_PREFIX + root.toLowerCase(), JSON.stringify(Array.from(set)));
}

export const App: React.FC = () => {
  const [rootPath, setRootPath] = useState<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);
  const [repos, setRepos] = useState<RepoInfo[]>([]);
  const [hiddenPaths, setHiddenPaths] = useState<Set<string>>(new Set());
  const [customOrder, setCustomOrder] = useState<string[]>([]);
  const [activeRepoPath, setActiveRepoPath] = useState<string | null>(null);
  const [gitRefreshToken, setGitRefreshToken] = useState(0);
  const [gitTab, setGitTab] = useState<GitTabId>('log');
  const [lastNonTermTab, setLastNonTermTab] = useState<GitTabId>('log');
  const [terminalFocusNonce, setTerminalFocusNonce] = useState(0);
  const [gitMaximized, setGitMaximized] = useState(false);

  // Open editor tabs
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [jumpTarget, setJumpTarget] = useState<{ path: string; line: number; nonce: number } | null>(null);
  const [revealTarget, setRevealTarget] = useState<{ path: string; nonce: number } | null>(null);
  const [findModalOpen, setFindModalOpen] = useState(false);
  const [dashboardOpen, setDashboardOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [externalPathFilter, setExternalPathFilter] = useState<{ path: string; nonce: number } | null>(null);

  // Diff overlay in editor area (when clicking a file in Git Log)
  const [diffModal, setDiffModal] = useState<{ title: string; diffText: string } | null>(null);

  // Split pane sizes
  const [sidebarWidth, setSidebarWidth] = useState(265);
  const [gitHeight, setGitHeight] = useState(370);
  const [busyAction, setBusyAction] = useState(false);
  const sessionRestoredRootRef = useRef<string | null>(null);

  // Toasts
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(1);

  const notify = useCallback(
    (message: string, type: 'info' | 'success' | 'error' = 'info', action?: ToastAction) => {
      const id = toastSeq.current++;
      setToasts((prev) => [...prev.slice(-3), { id, message, type, action }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, action ? 9000 : 3400);
    },
    []
  );

  const loadWorkspace = useCallback(
    async (folderPath: string, restoreSession = false) => {
      try {
        const info = await window.api.getWorkspaceInfo(folderPath);
        const hidden = loadHiddenSet(info.rootPath);
        const order = loadOrderList(info.rootPath);
        const savedSession = restoreSession ? loadSession(info.rootPath) : {};

        setRootPath(info.rootPath);
        setHiddenPaths(hidden);
        setCustomOrder(order);
        setRepos(info.repos);
        localStorage.setItem(LAST_WORKSPACE_KEY, info.rootPath);

        const visRepos = info.repos.filter((r) => !hidden.has(r.path.toLowerCase()));
        setActiveRepoPath((prev) => {
          if (restoreSession && savedSession.activeRepoPath && visRepos.some((r) => r.path === savedSession.activeRepoPath)) {
            return savedSession.activeRepoPath;
          }
          if (prev && visRepos.some((r) => r.path === prev)) return prev;
          return visRepos[0]?.path || null;
        });

        if (restoreSession) {
          if (savedSession.gitTab) setGitTab(savedSession.gitTab);
          if (typeof savedSession.gitMaximized === 'boolean') setGitMaximized(savedSession.gitMaximized);
          if (typeof savedSession.sidebarWidth === 'number') setSidebarWidth(savedSession.sidebarWidth);
          if (typeof savedSession.gitHeight === 'number') setGitHeight(savedSession.gitHeight);

          // Restore open editor tabs
          if (Array.isArray(savedSession.openFilePaths) && savedSession.openFilePaths.length > 0) {
            const restoredTabs: OpenTab[] = [];
            for (const fp of savedSession.openFilePaths.slice(0, 20)) {
              if (OFFICE_EXT_RE.test(fp)) {
                restoredTabs.push({
                  path: fp,
                  content: '',
                  savedContent: '',
                  isBinary: true,
                  tooLarge: false,
                  size: 0,
                  lineEnding: 'LF',
                });
              } else {
                try {
                  const res = await window.api.readFile(fp);
                  restoredTabs.push({
                    path: res.path,
                    content: res.content,
                    savedContent: res.content,
                    isBinary: res.isBinary,
                    tooLarge: res.tooLarge,
                    size: res.size,
                    lineEnding: res.lineEnding,
                  });
                } catch {
                  // skip files that no longer exist
                }
              }
            }
            setTabs(restoredTabs);
            if (
              savedSession.activeFilePath &&
              restoredTabs.some((t) => t.path === savedSession.activeFilePath)
            ) {
              setActiveFilePath(savedSession.activeFilePath);
            } else {
              setActiveFilePath(restoredTabs[0]?.path || null);
            }
          }
          sessionRestoredRootRef.current = info.rootPath;
        }

        setGitRefreshToken((n) => n + 1);
      } catch (err: any) {
        notify(`打开工作区失败: ${err?.message || String(err)}`, 'error');
      }
    },
    [notify]
  );

  useEffect(() => {
    const saved = localStorage.getItem(LAST_WORKSPACE_KEY);
    if (saved) {
      loadWorkspace(saved, true);
    }
  }, [loadWorkspace]);

  // Persist workspace session state whenever tabs / active repo / panel layout changes
  useEffect(() => {
    if (!rootPath || sessionRestoredRootRef.current !== rootPath) return;
    saveSession(rootPath, {
      activeRepoPath,
      gitTab,
      gitMaximized,
      sidebarWidth,
      gitHeight,
      openFilePaths: tabs.map((t) => t.path),
      activeFilePath,
    });
  }, [rootPath, activeRepoPath, gitTab, gitMaximized, sidebarWidth, gitHeight, tabs, activeFilePath]);

  // Global keyboard shortcuts (Ctrl+Shift+C copy path, Ctrl+W close active tab)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const isMod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (isMod && !e.shiftKey && key === 'j') {
        e.preventDefault();
        if (gitTab === 'terminal') {
          setGitTab(lastNonTermTab);
        } else {
          setLastNonTermTab(gitTab);
          setGitTab('terminal');
          setTerminalFocusNonce((n) => n + 1);
        }
        return;
      }

      if (isMod && e.shiftKey && key === 'f') {
        if (rootPath) {
          e.preventDefault();
          setFindModalOpen(true);
        }
        return;
      }

      if (isMod && e.shiftKey && key === 'c') {
        const targetPath = activeFilePath || activeRepoPath || rootPath;
        if (targetPath) {
          e.preventDefault();
          navigator.clipboard.writeText(targetPath);
          notify(`已复制路径: ${targetPath}`, 'info');
        }
        return;
      }

      if (isMod && !e.shiftKey && key === 'w' && activeFilePath) {
        e.preventDefault();
        handleCloseTab(activeFilePath);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFilePath, activeRepoPath, rootPath, notify, tabs, gitTab, lastNonTermTab]);

  // Auto-refresh Git status & repos when window regains focus (debounced 3s)
  const lastFocusRefreshRef = useRef(0);
  useEffect(() => {
    const onFocus = () => {
      const now = Date.now();
      if (rootPath && now - lastFocusRefreshRef.current > 3000) {
        lastFocusRefreshRef.current = now;
        loadWorkspace(rootPath);
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [rootPath, loadWorkspace]);

  // Warn before closing window if there are unsaved editor tabs
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasDirty = tabs.some((t) => t.content !== t.savedContent);
      if (hasDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [tabs]);

  const handleOpenFolder = async () => {
    const selected = await window.api.selectFolder();
    if (!selected) return;
    setTabs([]);
    setActiveFilePath(null);
    setDiffModal(null);
    await loadWorkspace(selected, true);
    notify(`已打开工作区: ${selected}`, 'success');
  };

  const handleRefreshAll = useCallback(async () => {
    if (rootPath) {
      await loadWorkspace(rootPath);
    } else {
      setGitRefreshToken((n) => n + 1);
    }
  }, [rootPath, loadWorkspace]);

  const handleSelectFile = async (filePath: string) => {
    setDiffModal(null);
    // Automatically match active Git repo if this file belongs to one of the scanned repos
    const normalized = filePath.toLowerCase();
    const matchedRepo = repos
      .filter((r) => normalized.startsWith(r.path.toLowerCase()))
      .sort((a, b) => b.path.length - a.path.length)[0];
    if (matchedRepo && matchedRepo.path !== activeRepoPath) {
      setActiveRepoPath(matchedRepo.path);
    }

    const existing = tabs.find((t) => t.path === filePath);
    if (existing) {
      setActiveFilePath(filePath);
      return;
    }

    if (OFFICE_EXT_RE.test(filePath)) {
      const officeTab: OpenTab = {
        path: filePath,
        content: '',
        savedContent: '',
        isBinary: true,
        tooLarge: false,
        size: 0,
        lineEnding: 'LF',
      };
      setTabs((prev) => [...prev, officeTab]);
      setActiveFilePath(filePath);
      return;
    }

    try {
      const res = await window.api.readFile(filePath);
      const newTab: OpenTab = {
        path: res.path,
        content: res.content,
        savedContent: res.content,
        isBinary: res.isBinary,
        tooLarge: res.tooLarge,
        size: res.size,
        lineEnding: res.lineEnding,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveFilePath(filePath);
    } catch (err: any) {
      notify(`读取文件失败: ${err?.message || String(err)}`, 'error');
    }
  };

  const handleShowFileHistory = useCallback(
    (fullPath: string) => {
      const normalized = fullPath.toLowerCase();
      const matchedRepo = repos
        .filter((r) => normalized.startsWith(r.path.toLowerCase()))
        .sort((a, b) => b.path.length - a.path.length)[0];

      if (!matchedRepo) {
        notify('该文件不在任何 Git 仓库内，无法查看 Git 历史', 'error');
        return;
      }

      const relPath = fullPath
        .slice(matchedRepo.path.length)
        .replace(/^[\\/]+/, '')
        .replace(/\\/g, '/');

      setActiveRepoPath(matchedRepo.path);
      setGitTab('log');
      setExternalPathFilter({ path: relPath, nonce: Date.now() });
      notify(`正在查看文件历史: ${relPath}`, 'info');
    },
    [repos, notify]
  );

  const handleJumpToFileLine = async (filePath: string, line: number) => {
    await handleSelectFile(filePath);
    setJumpTarget({ path: filePath, line, nonce: Date.now() });
  };

  const handleCloseTab = (filePath: string) => {
    const tab = tabs.find((t) => t.path === filePath);
    if (tab && tab.content !== tab.savedContent) {
      if (!window.confirm(`文件 ${filePath} 有未保存的修改，确定关闭吗？`)) {
        return;
      }
    }
    setTabs((prev) => {
      const next = prev.filter((t) => t.path !== filePath);
      if (activeFilePath === filePath) {
        setActiveFilePath(next.length > 0 ? next[next.length - 1].path : null);
      }
      return next;
    });
  };

  const handleChangeContent = (filePath: string, content: string) => {
    setTabs((prev) => prev.map((t) => (t.path === filePath ? { ...t, content } : t)));
  };

  const handleReloadFile = async (filePath: string) => {
    try {
      const res = await window.api.readFile(filePath);
      setTabs((prev) =>
        prev.map((t) =>
          t.path === filePath
            ? {
                ...t,
                content: res.content,
                savedContent: res.content,
                isBinary: res.isBinary,
                tooLarge: res.tooLarge,
                size: res.size,
                lineEnding: res.lineEnding,
              }
            : t
        )
      );
      notify('已从磁盘重新加载文件', 'info');
    } catch (err: any) {
      notify(`重新加载失败: ${err?.message || String(err)}`, 'error');
    }
  };

  const handleSaveFile = async (filePath: string) => {
    const tab = tabs.find((t) => t.path === filePath);
    if (!tab) return;
    const res = await window.api.writeFile(filePath, tab.content);
    if (res.ok) {
      setTabs((prev) => prev.map((t) => (t.path === filePath ? { ...t, savedContent: tab.content } : t)));
      notify('文件已保存', 'success');
      setGitRefreshToken((n) => n + 1);
    } else {
      notify(`保存失败: ${res.error}`, 'error');
    }
  };

  const runQuickGitAction = async (kind: 'fetch' | 'pull' | 'push') => {
    if (!activeRepoPath) return;
    setBusyAction(true);
    try {
      const res =
        kind === 'fetch'
          ? await window.api.gitFetch(activeRepoPath)
          : kind === 'pull'
          ? await window.api.gitPull(activeRepoPath)
          : await window.api.gitPush(activeRepoPath);

      if (res.ok) {
        const mrUrl = kind === 'push' ? (res as { ok: boolean; mrUrl?: string }).mrUrl : undefined;
        if (mrUrl) {
          notify('Git PUSH 成功', 'success', {
            label: '打开创建 MR / PR',
            onClick: () => window.api.openExternalUrl(mrUrl),
          });
        } else {
          notify(`Git ${kind.toUpperCase()} 成功`, 'success');
        }
        await handleRefreshAll();
      } else {
        notify(`Git ${kind.toUpperCase()} 失败: ${res.error}`, 'error');
      }
    } finally {
      setBusyAction(false);
    }
  };

  // Drag resizers
  const startSidebarResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      setSidebarWidth(Math.max(180, Math.min(520, startW + (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startGitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = gitHeight;
    const onMove = (ev: MouseEvent) => {
      const maxH = window.innerHeight - 160;
      setGitHeight(Math.max(180, Math.min(maxH, startH - (ev.clientY - startY))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleHidePath = useCallback(
    (targetPath: string) => {
      if (!rootPath) return;
      const lower = targetPath.toLowerCase();
      setHiddenPaths((prev) => {
        const next = new Set(prev);
        next.add(lower);
        saveHiddenSet(rootPath, next);
        return next;
      });
      if (activeRepoPath && activeRepoPath.toLowerCase().startsWith(lower)) {
        const nextRepo = repos.find(
          (r) => !r.path.toLowerCase().startsWith(lower) && !hiddenPaths.has(r.path.toLowerCase())
        );
        setActiveRepoPath(nextRepo?.path || null);
      }
      notify('已从工作区移除（未删除本地文件，可在顶部一键恢复）', 'info');
    },
    [rootPath, activeRepoPath, repos, hiddenPaths, notify]
  );

  const handleRestoreHidden = useCallback(() => {
    if (!rootPath) return;
    const empty = new Set<string>();
    setHiddenPaths(empty);
    saveHiddenSet(rootPath, empty);
    if (!activeRepoPath && repos.length > 0) {
      setActiveRepoPath(repos[0].path);
    }
    notify('已恢复所有被移除的工作区项目', 'success');
  }, [rootPath, activeRepoPath, repos, notify]);

  const handleUpdateOrder = useCallback(
    (newOrder: string[]) => {
      if (!rootPath) return;
      setCustomOrder(newOrder);
      saveOrderList(rootPath, newOrder);
    },
    [rootPath]
  );

  const visibleRepos = repos
    .filter((r) => {
      const rp = r.path.toLowerCase();
      for (const h of hiddenPaths) {
        if (rp === h || rp.startsWith(h + '\\') || rp.startsWith(h + '/')) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (customOrder.length === 0) return 0;
      const idxA = customOrder.indexOf(a.path.toLowerCase());
      const idxB = customOrder.indexOf(b.path.toLowerCase());
      if (idxA === -1 && idxB === -1) return 0;
      if (idxA === -1) return 1;
      if (idxB === -1) return -1;
      return idxA - idxB;
    });

  const activeRepo = visibleRepos.find((r) => r.path === activeRepoPath) || null;
  const activeTabObj = tabs.find((t) => t.path === activeFilePath) || null;

  return (
    <div className="app-shell">
      {/* Top Toolbar */}
      <div className="top-toolbar">
        <div className="toolbar-left">
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 700,
              padding: '2px 6px',
              borderRadius: 4,
              background: 'linear-gradient(135deg, #2563eb, #7c3aed)',
              color: '#fff',
              letterSpacing: '0.4px',
            }}
            title="LiteIDEA Pro Commercial Edition"
          >
            PRO
          </span>
          <button className="toolbar-btn outlined" onClick={handleOpenFolder}>
            <FolderOpen size={14} color="#2563eb" />
            打开文件夹
          </button>

          {rootPath && (
            <span className="workspace-path-pill" title={rootPath}>
              {rootPath}
            </span>
          )}

          {visibleRepos.length > 0 && (
            <>
              <div className="toolbar-divider" />
              <GitBranch size={14} color="#3574f0" />
              <select
                className="repo-select"
                value={activeRepoPath || ''}
                onChange={(e) => setActiveRepoPath(e.target.value)}
                title="切换当前 Git 仓库"
              >
                {visibleRepos.map((r) => (
                  <option key={r.path} value={r.path}>
                    {r.relativePath === '.' ? r.name : r.relativePath} ({r.currentBranch}
                    {r.changeCount > 0 ? ` *${r.changeCount}` : ''})
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        <div className="toolbar-right">
          {visibleRepos.length > 0 && (
            <button
              className="toolbar-btn outlined"
              onClick={() => setDashboardOpen(true)}
              title="打开多仓库总控台（批量 Fetch / Pull / Push / 切分支）"
            >
              <Layers size={13} color="#3574f0" /> 多仓总控台 ({visibleRepos.length})
            </button>
          )}
          <button
            className="toolbar-btn"
            onClick={() => setAiSettingsOpen(true)}
            title="配置 AI Commit / 变更摘要助手 (BYOK)"
          >
            <Sparkles size={13} color="#8b5cf6" /> AI 设置
          </button>
          <button
            className="toolbar-btn"
            disabled={!rootPath}
            onClick={() => setFindModalOpen(true)}
            title="全局搜索文件内容 (Ctrl+Shift+F)"
          >
            <Search size={13} /> 全局搜索
          </button>
          <div className="toolbar-divider" />
          <button
            className="toolbar-btn"
            disabled={!activeRepoPath || busyAction}
            onClick={() => runQuickGitAction('fetch')}
            title="Git Fetch (--all --prune)"
          >
            <RefreshCw size={13} /> Fetch
          </button>
          <button
            className="toolbar-btn"
            disabled={!activeRepoPath || busyAction}
            onClick={() => runQuickGitAction('pull')}
            title="Git Pull"
          >
            <ArrowDownToLine size={13} /> Pull
          </button>
          <button
            className="toolbar-btn"
            disabled={!activeRepoPath || busyAction}
            onClick={() => runQuickGitAction('push')}
            title="Git Push"
          >
            <ArrowUpFromLine size={13} /> Push
          </button>
          <button
            className="toolbar-btn"
            disabled={!activeRepoPath}
            onClick={() => setGitTab('local')}
            title="打开 Local Changes 提交面板"
          >
            <GitCommitHorizontal size={14} color="var(--status-added)" /> Commit
          </button>
          <div className="toolbar-divider" />
          <button
            className="toolbar-btn"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            title={theme === 'light' ? '切换为 Dark 暗色主题' : '切换为 Light 亮色主题'}
          >
            {theme === 'light' ? <Moon size={13} /> : <Sun size={13} color="#fbbf24" />}
            {theme === 'light' ? 'Dark' : 'Light'}
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="main-body">
        {!gitMaximized && (
          <>
            <div className="upper-workspace">
              <div className="project-sidebar" style={{ width: sidebarWidth }}>
                <ProjectTree
                  rootPath={rootPath}
                  repos={visibleRepos}
                  hiddenPaths={hiddenPaths}
                  customOrder={customOrder}
                  activeRepoPath={activeRepoPath}
                  activeFilePath={activeFilePath}
                  revealTarget={revealTarget}
                  onSelectFile={handleSelectFile}
                  onSelectRepo={(rp) => setActiveRepoPath(rp)}
                  onShowFileHistory={handleShowFileHistory}
                  onHidePath={handleHidePath}
                  onRestoreHidden={handleRestoreHidden}
                  onUpdateOrder={handleUpdateOrder}
                  onRefreshWorkspace={handleRefreshAll}
                  onNotify={notify}
                />
              </div>

              <div className="resizer-v" onMouseDown={startSidebarResize} />

              {diffModal ? (
                <DiffViewer
                  title={diffModal.title}
                  diffText={diffModal.diffText}
                  onClose={() => setDiffModal(null)}
                />
              ) : (
                <CodeEditorPane
                  tabs={tabs}
                  activePath={activeFilePath}
                  jumpTarget={jumpTarget}
                  onSelectTab={setActiveFilePath}
                  onCloseTab={handleCloseTab}
                  onChangeContent={handleChangeContent}
                  onSaveFile={handleSaveFile}
                  onReloadFile={handleReloadFile}
                  onCursorChange={setCursorPos}
                />
              )}
            </div>

            <div className="resizer-h" onMouseDown={startGitResize} />
          </>
        )}

        <div style={{ height: gitMaximized ? '100%' : gitHeight, flexShrink: 0, display: 'flex', flexDirection: 'column' }}>
          <GitToolWindow
            repoPath={activeRepoPath}
            rootPath={rootPath}
            repoName={activeRepo?.name}
            initialChangeCount={activeRepo?.changeCount ?? 0}
            externalPathFilter={externalPathFilter}
            terminalFocusNonce={terminalFocusNonce}
            activeTab={gitTab}
            onChangeTab={(tab) => {
              if (tab !== 'terminal') setLastNonTermTab(tab);
              else setTerminalFocusNonce((n) => n + 1);
              setGitTab(tab);
            }}
            refreshToken={gitRefreshToken}
            maximized={gitMaximized}
            onToggleMaximize={() => setGitMaximized((m) => !m)}
            onRefresh={handleRefreshAll}
            onOpenDiff={(title, diffText, fullFilePath) => {
              setDiffModal({ title, diffText });
              if (fullFilePath) {
                setRevealTarget({ path: fullFilePath, nonce: Date.now() });
              }
              if (gitMaximized) setGitMaximized(false);
            }}
            onJumpToSource={(fullPath) => {
              handleSelectFile(fullPath);
              if (gitMaximized) setGitMaximized(false);
            }}
            onPreviewSource={(fullPath) => {
              handleSelectFile(fullPath);
            }}
            onDiffFileSaved={(fullPath) => {
              if (tabs.some((t) => t.path === fullPath)) {
                handleReloadFile(fullPath);
              }
            }}
            onShowFileHistory={handleShowFileHistory}
            onRepoMutated={handleRefreshAll}
            onNotify={notify}
          />
        </div>
      </div>

      {/* IDEA-style Status Bar */}
      <div className="status-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span>
            {activeRepo ? (
              <>
                <GitBranch size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                <b>{activeRepo.name}</b>: {activeRepo.currentBranch}
              </>
            ) : (
              'LiteIDEA Git · 零编译轻量模式'
            )}
          </span>
          {activeFilePath && (
            <span style={{ color: 'var(--text-muted)' }}>{activeFilePath}</span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {activeTabObj && (
            <>
              <span>
                {cursorPos.line}:{cursorPos.col}
              </span>
              <span>{activeTabObj.lineEnding}</span>
              <span>UTF-8</span>
            </>
          )}
          <span>LiteIDEA Pro · 零编译极低内存</span>
        </div>
      </div>

      {/* Multi-Repo Dashboard Modal */}
      <MultiRepoDashboard
        open={dashboardOpen}
        repos={visibleRepos}
        onClose={() => setDashboardOpen(false)}
        onSelectRepo={(rp, targetTab) => {
          setActiveRepoPath(rp);
          if (targetTab) setGitTab(targetTab);
        }}
        onRefreshAll={handleRefreshAll}
        onNotify={notify}
      />

      {/* AI Settings Modal */}
      <AiSettingsModal
        open={aiSettingsOpen}
        onClose={() => setAiSettingsOpen(false)}
        onSaved={() => notify('AI 配置已保存', 'success')}
      />

      {/* Find in Files Modal (Ctrl+Shift+F) */}
      <FindInFilesModal
        open={findModalOpen}
        rootPath={rootPath}
        activeRepoPath={activeRepoPath}
        activeRepoName={activeRepo?.name}
        onClose={() => setFindModalOpen(false)}
        onJumpToMatch={handleJumpToFileLine}
      />

      {/* Toasts */}
      <div className="toast-container">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-item ${t.type}`}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <span>{t.message}</span>
              {t.action && (
                <button
                  className="toolbar-btn primary"
                  style={{ height: 22, padding: '0 8px', fontSize: 11.5, flexShrink: 0 }}
                  onClick={() => {
                    t.action?.onClick();
                    setToasts((prev) => prev.filter((x) => x.id !== t.id));
                  }}
                >
                  {t.action.label}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default App;
