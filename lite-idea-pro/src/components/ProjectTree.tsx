import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  ArrowUpToLine,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ClipboardPaste,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  FileCode2,
  FileJson,
  FilePlus,
  FileText,
  Folder,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  History,
  Pencil,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { FsEntry, RepoInfo } from '../types/ipc';

interface ProjectTreeProps {
  rootPath: string | null;
  repos: RepoInfo[];
  hiddenPaths: Set<string>;
  customOrder: string[];
  activeRepoPath: string | null;
  activeFilePath: string | null;
  revealTarget?: { path: string; nonce: number } | null;
  onSelectFile: (filePath: string) => void;
  onSelectRepo: (repoPath: string) => void;
  onShowFileHistory: (filePath: string) => void;
  onHidePath: (targetPath: string) => void;
  onRestoreHidden: () => void;
  onUpdateOrder: (newOrder: string[]) => void;
  onRefreshWorkspace: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

function getFileIcon(ext?: string) {
  switch (ext) {
    case '.md':
    case '.markdown':
    case '.txt':
      return <FileText size={14} color="#0284c7" style={{ flexShrink: 0 }} />;
    case '.json':
    case '.yaml':
    case '.yml':
    case '.xml':
    case '.toml':
      return <FileJson size={14} color="#d97706" style={{ flexShrink: 0 }} />;
    default:
      return <FileCode2 size={14} color="#64748b" style={{ flexShrink: 0 }} />;
  }
}

function getParentDir(p: string): string {
  const idx = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
  return idx > 0 ? p.slice(0, idx) : p;
}

function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${sep}${name}`;
}

function renderHighlightedName(name: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return name;

  const lowerName = name.toLowerCase();
  const lowerQ = q.toLowerCase();

  // 1. Contiguous substring highlight
  const subIdx = lowerName.indexOf(lowerQ);
  if (subIdx !== -1) {
    return (
      <>
        {name.slice(0, subIdx)}
        <mark style={{ background: '#fde047', color: '#111827', borderRadius: 2, padding: '0 1px' }}>
          {name.slice(subIdx, subIdx + q.length)}
        </mark>
        {name.slice(subIdx + q.length)}
      </>
    );
  }

  // 2. Fuzzy subsequence / multi-token character highlight
  const matchedIndices = new Set<number>();
  const tokens = lowerQ.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => lowerName.includes(t))) {
    for (const t of tokens) {
      const idx = lowerName.indexOf(t);
      if (idx !== -1) {
        for (let k = idx; k < idx + t.length; k++) matchedIndices.add(k);
      }
    }
  } else {
    let qi = 0;
    for (let ni = 0; ni < lowerName.length && qi < lowerQ.length; ni++) {
      if (lowerName[ni] === lowerQ[qi]) {
        matchedIndices.add(ni);
        qi++;
      }
    }
  }

  if (matchedIndices.size === 0) return name;

  return Array.from(name).map((ch, idx) =>
    matchedIndices.has(idx) ? (
      <mark key={idx} style={{ background: '#fde047', color: '#111827', borderRadius: 2 }}>
        {ch}
      </mark>
    ) : (
      <React.Fragment key={idx}>{ch}</React.Fragment>
    )
  );
}

const EXPANDED_DIRS_PREFIX = 'lite-idea-git:expanded:';

function loadExpandedDirs(root: string): string[] {
  try {
    const raw = localStorage.getItem(EXPANDED_DIRS_PREFIX + root.toLowerCase());
    if (!raw) return [root];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.length > 0 ? arr : [root];
  } catch {
    return [root];
  }
}

export const ProjectTree: React.FC<ProjectTreeProps> = ({
  rootPath,
  repos,
  hiddenPaths,
  customOrder,
  activeRepoPath,
  activeFilePath,
  revealTarget,
  onSelectFile,
  onSelectRepo,
  onShowFileHistory,
  onHidePath,
  onRestoreHidden,
  onUpdateOrder,
  onRefreshWorkspace,
  onNotify,
}) => {
  const [childrenMap, setChildrenMap] = useState<Record<string, FsEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FsEntry[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [dragPath, setDragPath] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{ path: string; pos: 'above' | 'below' } | null>(null);
  const [focusedEntry, setFocusedEntry] = useState<FsEntry | null>(null);
  const [copiedEntry, setCopiedEntry] = useState<FsEntry | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    entry: FsEntry;
    isRepo: boolean;
    isTopLevel: boolean;
  } | null>(null);

  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const repoByPath = new Map(repos.map((r) => [r.path.toLowerCase(), r]));

  const loadDir = useCallback(async (dirPath: string) => {
    try {
      const entries = await window.api.readDir(dirPath);
      setChildrenMap((prev) => ({ ...prev, [dirPath]: entries }));
    } catch {
      // ignore permission errors
    }
  }, []);

  useEffect(() => {
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  useEffect(() => {
    if (!rootPath) {
      setChildrenMap({});
      setExpanded(new Set());
      setSearchResults(null);
      setSearchQuery('');
      return;
    }
    const savedExpanded = loadExpandedDirs(rootPath);
    const initialSet = new Set<string>([rootPath, ...savedExpanded]);
    setExpanded(initialSet);
    // Load root and previously expanded directories so the tree opens in the exact previous state
    Promise.all(Array.from(initialSet).slice(0, 40).map((d) => loadDir(d)));
  }, [rootPath, loadDir]);

  useEffect(() => {
    if (!rootPath || expanded.size === 0) return;
    try {
      localStorage.setItem(
        EXPANDED_DIRS_PREFIX + rootPath.toLowerCase(),
        JSON.stringify(Array.from(expanded).slice(0, 60))
      );
    } catch {
      // ignore
    }
  }, [rootPath, expanded]);

  useEffect(() => {
    if (!rootPath || !searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const found = await window.api.searchFiles(rootPath, searchQuery);
        setSearchResults(
          found.filter((f) => {
            const lp = f.path.toLowerCase();
            for (const h of hiddenPaths) {
              if (lp === h || lp.startsWith(h + '\\') || lp.startsWith(h + '/')) return false;
            }
            return true;
          })
        );
      } finally {
        setSearching(false);
      }
    }, 260);
    return () => clearTimeout(timer);
  }, [rootPath, searchQuery, hiddenPaths]);

  const revealFileInTree = useCallback(
    async (filePath: string) => {
      if (!rootPath || !filePath) return;
      const normRoot = rootPath.replace(/[\\/]+$/, '');
      if (!filePath.toLowerCase().startsWith(normRoot.toLowerCase())) return;

      const sep = rootPath.includes('\\') ? '\\' : '/';
      const parentDir = getParentDir(filePath);
      const rel = parentDir.slice(normRoot.length).replace(/^[\\/]+/, '');
      const parts = rel ? rel.split(/[\\/]+/).filter(Boolean) : [];

      const dirsToExpand: string[] = [normRoot];
      let acc = normRoot;
      for (const part of parts) {
        acc = `${acc}${sep}${part}`;
        dirsToExpand.push(acc);
      }

      await Promise.all(dirsToExpand.map((d) => loadDir(d)));
      setExpanded((prev) => {
        const next = new Set(prev);
        for (const d of dirsToExpand) next.add(d);
        return next;
      });

      // Wait for DOM to render expanded children, then scroll the file row (or its parent dir if deleted) into view
      setTimeout(() => {
        const el =
          rowRefs.current.get(filePath.toLowerCase()) ||
          rowRefs.current.get(parentDir.toLowerCase());
        if (el) {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }, 80);
    },
    [rootPath, loadDir]
  );

  // Auto-locate active opened file in Project tree whenever activeFilePath changes
  useEffect(() => {
    if (!activeFilePath || searchQuery.trim()) return;
    revealFileInTree(activeFilePath);
  }, [activeFilePath, searchQuery, revealFileInTree]);

  // Also auto-locate when explicitly requested (e.g. clicking a changed file in Git Log)
  useEffect(() => {
    if (!revealTarget?.path) return;
    setSearchQuery('');
    setSearchResults(null);
    setFocusedEntry({
      name: revealTarget.path.split(/[\\/]/).pop() || revealTarget.path,
      path: revealTarget.path,
      isDirectory: false,
    });
    revealFileInTree(revealTarget.path);
  }, [revealTarget, revealFileInTree]);

  const revealDirInTree = async (targetDir: string) => {
    if (!rootPath) return;
    const normRoot = rootPath.replace(/[\\/]+$/, '');
    const sep = rootPath.includes('\\') ? '\\' : '/';
    const rel = targetDir.slice(normRoot.length).replace(/^[\\/]+/, '');
    const parts = rel ? rel.split(/[\\/]+/).filter(Boolean) : [];
    const dirsToExpand: string[] = [normRoot];
    let acc = normRoot;
    for (const part of parts) {
      acc = `${acc}${sep}${part}`;
      dirsToExpand.push(acc);
    }

    await Promise.all(dirsToExpand.map((d) => loadDir(d)));
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const d of dirsToExpand) next.add(d);
      return next;
    });
    setSearchQuery('');
    setSearchResults(null);

    setTimeout(() => {
      const el = rowRefs.current.get(targetDir.toLowerCase());
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }, 80);
  };

  const toggleDir = async (dirPath: string) => {
    const next = new Set(expanded);
    if (next.has(dirPath)) {
      next.delete(dirPath);
      setExpanded(next);
    } else {
      next.add(dirPath);
      setExpanded(next);
      if (!childrenMap[dirPath]) {
        await loadDir(dirPath);
      }
    }
  };

  const handleCtxAction = async (action: string, entry: FsEntry) => {
    setCtxMenu(null);

    if (action === 'open-file') {
      onSelectFile(entry.path);
      return;
    }
    if (action === 'file-history') {
      onShowFileHistory(entry.path);
      return;
    }
    if (action === 'select-repo') {
      onSelectRepo(entry.path);
      return;
    }
    if (action === 'hide') {
      onHidePath(entry.path);
      return;
    }
    if (action === 'pin-top') {
      if (!rootPath) return;
      const topEntries = getSortedEntries(rootPath, 0);
      const lower = entry.path.toLowerCase();
      const next = [lower, ...topEntries.map((x) => x.path.toLowerCase()).filter((p) => p !== lower)];
      onUpdateOrder(next);
      onNotify(`已将 ${entry.name} 置顶`, 'success');
      return;
    }
    if (action === 'reset-order') {
      onUpdateOrder([]);
      onNotify('已重置为默认排序', 'info');
      return;
    }
    if (action === 'new-file') {
      const targetDir = entry.isDirectory ? entry.path : getParentDir(entry.path);
      const name = window.prompt('新建文件名:', '');
      if (!name || !name.trim()) return;
      const newPath = joinPath(targetDir, name.trim());
      const res = await window.api.createFile(newPath);
      if (res.ok) {
        await loadDir(targetDir);
        setExpanded((prev) => new Set(prev).add(targetDir));
        onSelectFile(newPath);
        onNotify(`已创建文件: ${name.trim()}`, 'success');
      } else {
        onNotify(`创建失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'new-dir') {
      const targetDir = entry.isDirectory ? entry.path : getParentDir(entry.path);
      const name = window.prompt('新建文件夹名:', '');
      if (!name || !name.trim()) return;
      const newPath = joinPath(targetDir, name.trim());
      const res = await window.api.createDir(newPath);
      if (res.ok) {
        await loadDir(targetDir);
        setExpanded((prev) => new Set(prev).add(targetDir));
        onNotify(`已创建文件夹: ${name.trim()}`, 'success');
      } else {
        onNotify(`创建失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'rename') {
      const newName = window.prompt('重命名为:', entry.name);
      if (!newName || !newName.trim() || newName.trim() === entry.name) return;
      const parent = getParentDir(entry.path);
      const newPath = joinPath(parent, newName.trim());
      const res = await window.api.renamePath(entry.path, newPath);
      if (res.ok) {
        await loadDir(parent);
        onRefreshWorkspace();
        onNotify(`已重命名为: ${newName.trim()}`, 'success');
      } else {
        onNotify(`重命名失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'copy-file') {
      setCopiedEntry(entry);
      onNotify(`已复制: ${entry.name}（选择目标目录后按 Ctrl+V 粘贴）`, 'info');
      return;
    }
    if (action === 'paste-file') {
      if (!copiedEntry) return;
      const targetDir = entry.isDirectory ? entry.path : getParentDir(entry.path);
      const res = await window.api.copyPath(copiedEntry.path, targetDir);
      if (res.ok) {
        await loadDir(targetDir);
        setExpanded((prev) => new Set(prev).add(targetDir));
        onRefreshWorkspace();
        const destName = res.destPath ? res.destPath.split(/[\\/]/).pop() : copiedEntry.name;
        onNotify(`已粘贴: ${destName}`, 'success');
      } else {
        onNotify(`粘贴失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'copy-abs') {
      navigator.clipboard.writeText(entry.path);
      onNotify(`已复制绝对路径: ${entry.path}`, 'info');
      return;
    }
    if (action === 'copy-rel') {
      const rel = rootPath && entry.path.startsWith(rootPath)
        ? entry.path.slice(rootPath.length).replace(/^[\\/]+/, '')
        : entry.name;
      navigator.clipboard.writeText(rel);
      onNotify(`已复制相对路径: ${rel}`, 'info');
      return;
    }
    if (action === 'reveal') {
      await window.api.revealInExplorer(entry.path);
      return;
    }
    if (action === 'terminal') {
      const targetDir = entry.isDirectory ? entry.path : getParentDir(entry.path);
      await window.api.openTerminal(targetDir);
      return;
    }
    if (action === 'refresh-dir') {
      await loadDir(entry.path);
      onRefreshWorkspace();
      return;
    }
    if (action === 'delete') {
      const label = entry.isDirectory ? `文件夹 "${entry.name}"` : `文件 "${entry.name}"`;
      if (!window.confirm(`确定删除 ${label}（移至 Windows 回收站）吗？`)) return;
      const res = await window.api.deleteFile(entry.path);
      if (res.ok) {
        await loadDir(getParentDir(entry.path));
        onRefreshWorkspace();
        onNotify(`已删除: ${entry.name}`, 'success');
      } else {
        onNotify(`删除失败: ${res.error}`, 'error');
      }
    }
  };

  const openContextMenu = (e: React.MouseEvent, entry: FsEntry, isRepo: boolean, isTopLevel = false) => {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 215;
    const menuH = 380;
    const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuH - 8);
    setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), entry, isRepo, isTopLevel });
  };

  const getSortedEntries = (dirPath: string, depth: number): FsEntry[] => {
    const raw = (childrenMap[dirPath] || []).filter(
      (entry) => !hiddenPaths.has(entry.path.toLowerCase())
    );
    if (depth !== 0 || customOrder.length === 0) return raw;
    return [...raw].sort((a, b) => {
      const idxA = customOrder.indexOf(a.path.toLowerCase());
      const idxB = customOrder.indexOf(b.path.toLowerCase());
      if (idxA === -1 && idxB === -1) return 0;
      if (idxA === -1) return 1;
      if (idxB === -1) return -1;
      return idxA - idxB;
    });
  };

  const handleDropTopLevel = (targetPath: string, pos: 'above' | 'below') => {
    if (!rootPath || !dragPath || dragPath === targetPath) {
      setDragPath(null);
      setDropIndicator(null);
      return;
    }
    const ordered = getSortedEntries(rootPath, 0).map((e) => e.path.toLowerCase());
    const fromKey = dragPath.toLowerCase();
    const toKey = targetPath.toLowerCase();

    const withoutDragged = ordered.filter((p) => p !== fromKey);
    let insertIdx = withoutDragged.indexOf(toKey);
    if (insertIdx === -1) {
      withoutDragged.push(fromKey);
    } else {
      if (pos === 'below') insertIdx += 1;
      withoutDragged.splice(insertIdx, 0, fromKey);
    }

    onUpdateOrder(withoutDragged);
    setDragPath(null);
    setDropIndicator(null);
  };

  const handleTreeKeyDown = async (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
      return;
    }

    const isMod = e.ctrlKey || e.metaKey;
    if (!isMod) return;

    const key = e.key.toLowerCase();

    // Ctrl+Shift+C: Copy selected file/folder absolute path
    if (e.shiftKey && key === 'c') {
      const pathToCopy = focusedEntry?.path || activeFilePath;
      if (pathToCopy) {
        e.preventDefault();
        navigator.clipboard.writeText(pathToCopy);
        onNotify(`已复制路径: ${pathToCopy}`, 'info');
      }
      return;
    }

    // Ctrl+C: Copy focused file/folder
    if (!e.shiftKey && key === 'c') {
      const textSel = window.getSelection()?.toString();
      if (textSel) return; // Allow normal text copy if text is selected
      if (focusedEntry) {
        e.preventDefault();
        setCopiedEntry(focusedEntry);
        onNotify(`已复制: ${focusedEntry.name}（按 Ctrl+V 粘贴）`, 'info');
      }
      return;
    }

    // Ctrl+V: Paste copied file/folder into focused folder (or parent dir)
    if (!e.shiftKey && key === 'v') {
      if (copiedEntry && rootPath) {
        e.preventDefault();
        const targetDir = focusedEntry
          ? focusedEntry.isDirectory
            ? focusedEntry.path
            : getParentDir(focusedEntry.path)
          : rootPath;
        const res = await window.api.copyPath(copiedEntry.path, targetDir);
        if (res.ok) {
          await loadDir(targetDir);
          setExpanded((prev) => new Set(prev).add(targetDir));
          onRefreshWorkspace();
          const destName = res.destPath ? res.destPath.split(/[\\/]/).pop() : copiedEntry.name;
          onNotify(`已粘贴: ${destName}`, 'success');
        } else {
          onNotify(`粘贴失败: ${res.error}`, 'error');
        }
      }
    }
  };

  const renderNodes = (dirPath: string, depth: number): React.ReactNode => {
    const entries = getSortedEntries(dirPath, depth);
    if (entries.length === 0) return null;

    return entries.map((entry) => {
        const isExp = expanded.has(entry.path);
        const repoInfo = repoByPath.get(entry.path.toLowerCase());
        const isSelectedFile =
          !entry.isDirectory &&
          (activeFilePath === entry.path ||
            (revealTarget?.path &&
              focusedEntry?.path?.toLowerCase() === entry.path.toLowerCase() &&
              revealTarget.path.toLowerCase() === entry.path.toLowerCase()));
        const isFocusedDir = entry.isDirectory && focusedEntry?.path === entry.path;
        const isSelectedRepo = entry.isDirectory && repoInfo && activeRepoPath === repoInfo.path;
        const isTop = depth === 0;
        const isDropAbove = isTop && dropIndicator?.path === entry.path && dropIndicator.pos === 'above';
        const isDropBelow = isTop && dropIndicator?.path === entry.path && dropIndicator.pos === 'below';

        return (
          <React.Fragment key={entry.path}>
            <div
              ref={(el) => {
                const key = entry.path.toLowerCase();
                if (el) rowRefs.current.set(key, el);
                else rowRefs.current.delete(key);
              }}
              className={`tree-row ${
                isSelectedFile ? 'selected-strong' : isFocusedDir || isSelectedRepo ? 'selected' : ''
              }`}
              draggable={isTop}
              onDragStart={(e) => {
                if (!isTop) return;
                setDragPath(entry.path);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', entry.path);
              }}
              onDragOver={(e) => {
                if (!isTop || !dragPath || dragPath === entry.path) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const rect = e.currentTarget.getBoundingClientRect();
                const pos = e.clientY - rect.top < rect.height / 2 ? 'above' : 'below';
                setDropIndicator({ path: entry.path, pos });
              }}
              onDragLeave={() => {
                if (dropIndicator?.path === entry.path) setDropIndicator(null);
              }}
              onDrop={(e) => {
                if (!isTop) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const pos = e.clientY - rect.top < rect.height / 2 ? 'above' : 'below';
                handleDropTopLevel(entry.path, pos);
              }}
              onDragEnd={() => {
                setDragPath(null);
                setDropIndicator(null);
              }}
              style={{
                paddingLeft: `${8 + depth * 15}px`,
                opacity: dragPath === entry.path ? 0.45 : 1,
                boxShadow: isDropAbove
                  ? 'inset 0 2px 0 0 #3574f0'
                  : isDropBelow
                  ? 'inset 0 -2px 0 0 #3574f0'
                  : undefined,
              }}
              onClick={() => {
                setFocusedEntry(entry);
                if (entry.isDirectory) {
                  toggleDir(entry.path);
                  if (repoInfo) {
                    onSelectRepo(repoInfo.path);
                  }
                } else {
                  onSelectFile(entry.path);
                }
              }}
              onContextMenu={(e) => {
                setFocusedEntry(entry);
                openContextMenu(e, entry, Boolean(repoInfo || entry.isGitRepo), isTop);
              }}
              title={`${entry.path}${isTop ? ' · 可上下拖拽排序' : ''} · 右键更多操作`}
            >
              {entry.isDirectory ? (
                <>
                  <span style={{ width: 14, display: 'inline-flex', flexShrink: 0 }}>
                    {isExp ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </span>
                  {entry.isGitRepo || repoInfo ? (
                    <FolderGit2 size={14} color="#2563eb" style={{ flexShrink: 0 }} />
                  ) : isExp ? (
                    <FolderOpen size={14} color="#eab308" style={{ flexShrink: 0 }} />
                  ) : (
                    <Folder size={14} color="#ca8a04" style={{ flexShrink: 0 }} />
                  )}
                </>
              ) : (
                <>
                  <span style={{ width: 14, flexShrink: 0 }} />
                  {getFileIcon(entry.ext)}
                </>
              )}

              <span className="tree-label">{entry.name}</span>

              {repoInfo && (
                <span
                  className={`repo-badge ${repoInfo.changeCount > 0 ? 'dirty' : ''}`}
                  title={`Git 仓库 · 分支 ${repoInfo.currentBranch} · ${repoInfo.changeCount} 处变更`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectRepo(repoInfo.path);
                  }}
                >
                  <GitBranch size={10} style={{ verticalAlign: '-1px', marginRight: 2 }} />
                  {repoInfo.currentBranch}
                  {repoInfo.changeCount > 0 ? ` *${repoInfo.changeCount}` : ''}
                </span>
              )}
            </div>
            {entry.isDirectory && isExp && renderNodes(entry.path, depth + 1)}
          </React.Fragment>
        );
      });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="pane-header">
        <span>Project</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {hiddenPaths.size > 0 && (
            <button
              className="toolbar-btn"
              style={{ height: 21, padding: '0 5px', fontSize: 11, color: '#2563eb' }}
              title="恢复已从工作区隐藏的项目/文件"
              onClick={onRestoreHidden}
            >
              <Eye size={11} /> 恢复({hiddenPaths.size})
            </button>
          )}
          {repos.length > 0 && (
            <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-secondary)' }}>
              {repos.length} 仓库
            </span>
          )}
          {activeFilePath && (
            <button
              className="toolbar-btn"
              style={{ height: 22, padding: '0 4px' }}
              title="定位当前打开的文件 (Select Opened File)"
              onClick={() => {
                setSearchQuery('');
                setSearchResults(null);
                revealFileInTree(activeFilePath);
              }}
            >
              <Crosshair size={13} />
            </button>
          )}
          {rootPath && (
            <button
              className="toolbar-btn"
              style={{ height: 22, padding: '0 4px' }}
              title="全部折叠 (Collapse All)"
              onClick={() => {
                setExpanded(new Set([rootPath]));
              }}
            >
              <ChevronsDownUp size={13} />
            </button>
          )}
          <button
            className="toolbar-btn"
            style={{ height: 22, padding: '0 4px' }}
            title="刷新目录与仓库列表"
            onClick={() => {
              if (rootPath) loadDir(rootPath);
              onRefreshWorkspace();
            }}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {rootPath && (
        <div className="sidebar-search">
          <div style={{ position: 'relative' }}>
            <Search
              size={12}
              style={{
                position: 'absolute',
                left: 7,
                top: 6,
                color: 'var(--text-muted)',
              }}
            />
            <input
              className="idea-input"
              style={{ paddingLeft: 24, paddingRight: searchQuery ? 22 : 8 }}
              placeholder="模糊搜索文件夹或文件名..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                style={{
                  position: 'absolute',
                  right: 5,
                  top: 5,
                  border: 'none',
                  background: 'transparent',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      )}

      <div className="tree-scroll" tabIndex={0} style={{ outline: 'none' }} onKeyDown={handleTreeKeyDown}>
        {!rootPath ? (
          <div className="empty-state" style={{ fontSize: 12 }}>
            <div>未打开文件夹</div>
            <div style={{ color: 'var(--text-muted)' }}>点击左上角「打开文件夹」选择项目总目录</div>
          </div>
        ) : searchResults !== null ? (
          <div>
            <div style={{ padding: '4px 10px', fontSize: 11, color: 'var(--text-muted)' }}>
              {searching ? '搜索中...' : `找到 ${searchResults.length} 个匹配项（支持文件夹与文件）`}
            </div>
            {searchResults.map((item) => {
              const repoInfo = repoByPath.get(item.path.toLowerCase());
              return (
                <div
                  key={item.path}
                  className={`tree-row ${activeFilePath === item.path ? 'selected-strong' : ''}`}
                  style={{ paddingLeft: 10 }}
                  onClick={() => {
                    setFocusedEntry(item);
                    if (item.isDirectory) {
                      revealDirInTree(item.path);
                      if (repoInfo) onSelectRepo(repoInfo.path);
                    } else {
                      setSearchQuery('');
                      setSearchResults(null);
                      onSelectFile(item.path);
                      revealFileInTree(item.path);
                    }
                  }}
                  onContextMenu={(e) => {
                    setFocusedEntry(item);
                    openContextMenu(e, item, Boolean(repoInfo || item.isGitRepo), false);
                  }}
                  title={item.path}
                >
                  {item.isDirectory ? (
                    item.isGitRepo || repoInfo ? (
                      <FolderGit2 size={14} color="#2563eb" style={{ flexShrink: 0 }} />
                    ) : (
                      <Folder size={14} color="#ca8a04" style={{ flexShrink: 0 }} />
                    )
                  ) : (
                    getFileIcon(item.ext)
                  )}
                  <span className="tree-label">{renderHighlightedName(item.name, searchQuery)}</span>
                  <span
                    className="tree-muted"
                    style={{
                      fontSize: 11,
                      color: 'var(--text-muted)',
                      marginLeft: 6,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {item.path.slice(rootPath.length + 1)}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          renderNodes(rootPath, 0)
        )}
      </div>

      {/* Project Tree Context Menu */}
      {ctxMenu && (
        <div
          className="context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y, minWidth: 205 }}
          onClick={(e) => e.stopPropagation()}
        >
          {!ctxMenu.entry.isDirectory && (
            <>
              <button
                className="context-menu-item"
                onClick={() => handleCtxAction('open-file', ctxMenu.entry)}
              >
                <FileCode2 size={13} />
                打开文件
              </button>
              <button
                className="context-menu-item"
                onClick={() => handleCtxAction('file-history', ctxMenu.entry)}
              >
                <History size={13} />
                查看文件历史 (File History)
              </button>
            </>
          )}
          {ctxMenu.isRepo && (
            <button
              className="context-menu-item"
              onClick={() => handleCtxAction('select-repo', ctxMenu.entry)}
            >
              <GitBranch size={13} />
              切换到此 Git 仓库
            </button>
          )}

          {ctxMenu.isTopLevel && (
            <button
              className="context-menu-item"
              onClick={() => handleCtxAction('pin-top', ctxMenu.entry)}
            >
              <ArrowUpToLine size={13} />
              置顶到第一个
            </button>
          )}
          {ctxMenu.isTopLevel && customOrder.length > 0 && (
            <button
              className="context-menu-item"
              onClick={() => handleCtxAction('reset-order', ctxMenu.entry)}
            >
              <RefreshCw size={13} />
              重置默认排序
            </button>
          )}

          <button
            className="context-menu-item"
            onClick={() => handleCtxAction('hide', ctxMenu.entry)}
          >
            <EyeOff size={13} />
            从工作区移除（隐藏）
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item"
            onClick={() => handleCtxAction('new-file', ctxMenu.entry)}
          >
            <FilePlus size={13} />
            新建文件...
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleCtxAction('new-dir', ctxMenu.entry)}
          >
            <FolderPlus size={13} />
            新建文件夹...
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleCtxAction('rename', ctxMenu.entry)}
          >
            <Pencil size={13} />
            重命名...
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item"
            onClick={() => handleCtxAction('copy-file', ctxMenu.entry)}
          >
            <Copy size={13} />
            复制 (Ctrl+C)
          </button>
          {copiedEntry && (
            <button
              className="context-menu-item"
              onClick={() => handleCtxAction('paste-file', ctxMenu.entry)}
            >
              <ClipboardPaste size={13} />
              粘贴 '{copiedEntry.name}' (Ctrl+V)
            </button>
          )}
          <button
            className="context-menu-item"
            onClick={() => handleCtxAction('copy-rel', ctxMenu.entry)}
          >
            <Copy size={13} />
            复制相对路径
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleCtxAction('copy-abs', ctxMenu.entry)}
          >
            <Copy size={13} />
            复制绝对路径 (Ctrl+Shift+C)
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleCtxAction('reveal', ctxMenu.entry)}
          >
            <FolderOpen size={13} />
            在资源管理器中打开
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleCtxAction('terminal', ctxMenu.entry)}
          >
            <Terminal size={13} />
            在此处打开终端
          </button>

          {ctxMenu.entry.isDirectory && (
            <button
              className="context-menu-item"
              onClick={() => handleCtxAction('refresh-dir', ctxMenu.entry)}
            >
              <RefreshCw size={13} />
              刷新此目录
            </button>
          )}

          <div className="context-menu-sep" />

          <button
            className="context-menu-item danger"
            onClick={() => handleCtxAction('delete', ctxMenu.entry)}
          >
            <Trash2 size={13} />
            删除（移至回收站）...
          </button>
        </div>
      )}
    </div>
  );
};
