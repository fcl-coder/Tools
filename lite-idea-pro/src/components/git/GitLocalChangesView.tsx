import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  EyeOff,
  FileCode2,
  FileDiff,
  Folder,
  FolderOpen,
  FolderTree,
  GitMerge,
  History,
  List,
  MinusCircle,
  Pencil,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { GitChangedFile } from '../../types/ipc';
import { DiffViewer } from '../DiffViewer';
import { MergeConflictModal } from '../pro/MergeConflictModal';
import { loadAiConfig } from '../pro/AiSettingsModal';
import { buildCompactFileTree, FileTreeNode, getDirName, getFileName } from '../../utils/format';

const CHANGES_VIEW_MODE_KEY = 'lite-idea-git:changesViewMode';

interface GitLocalChangesViewProps {
  repoPath: string;
  refreshToken: number;
  onOpenDiff: (title: string, diffText: string) => void;
  onJumpToSource: (fullPath: string) => void;
  onPreviewSource?: (fullPath: string) => void;
  onDiffFileSaved?: (fullPath: string) => void;
  onShowFileHistory: (fullPath: string) => void;
  onRepoMutated: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error', action?: { label: string; onClick: () => void }) => void;
  onChangeCount?: (count: number) => void;
}

export const GitLocalChangesView: React.FC<GitLocalChangesViewProps> = ({
  repoPath,
  refreshToken,
  onOpenDiff,
  onJumpToSource,
  onPreviewSource,
  onDiffFileSaved,
  onShowFileHistory,
  onRepoMutated,
  onNotify,
  onChangeCount,
}) => {
  const [files, setFiles] = useState<GitChangedFile[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [selectedFile, setSelectedFile] = useState<GitChangedFile | null>(null);
  // Multi-row highlight selection (Shift+Click / Ctrl+Click)
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const anchorIndexRef = useRef<number | null>(null);

  const [diffText, setDiffText] = useState('');
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');
  const [amend, setAmend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [conflictFile, setConflictFile] = useState<string | null>(null);
  const [leftWidth, setLeftWidth] = useState(360);
  const [viewMode, setViewMode] = useState<'tree' | 'flat'>(() => {
    return localStorage.getItem(CHANGES_VIEW_MODE_KEY) === 'flat' ? 'flat' : 'tree';
  });
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    file: GitChangedFile;
    targets: GitChangedFile[];
  } | null>(null);

  useEffect(() => {
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const toAbsolutePath = useCallback(
    (relPath: string) => {
      const sep = repoPath.includes('\\') ? '\\' : '/';
      const cleanRepo = repoPath.replace(/[\\/]+$/, '');
      const cleanRel = relPath.replace(/^"|"$/g, '').replace(/\//g, sep);
      return `${cleanRepo}${sep}${cleanRel}`;
    },
    [repoPath]
  );

  const startLeftResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = leftWidth;
    const onMove = (ev: MouseEvent) => {
      setLeftWidth(Math.max(240, Math.min(700, startW + (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const loadStatus = useCallback(async () => {
    if (!repoPath) return;
    const list = await window.api.gitGetStatus(repoPath);
    setFiles(list);
    onChangeCount?.(list.length);
    const validSet = new Set(list.map((f) => f.path));
    setChecked((prev) => {
      if (prev.size === 0) return new Set(list.map((f) => f.path));
      const kept = new Set<string>();
      for (const p of prev) {
        if (validSet.has(p)) kept.add(p);
      }
      return kept;
    });
    setSelectedPaths((prev) => {
      const kept = new Set<string>();
      for (const p of prev) {
        if (validSet.has(p)) kept.add(p);
      }
      return kept;
    });
    if (list.length > 0) {
      setSelectedFile((prev) => (prev && list.some((f) => f.path === prev.path) ? prev : list[0]));
    } else {
      setSelectedFile(null);
      setDiffText('');
      anchorIndexRef.current = null;
    }
  }, [repoPath, onChangeCount]);

  useEffect(() => {
    // Reset checked state when switching repo
    setChecked(new Set());
    setSelectedPaths(new Set());
    anchorIndexRef.current = null;
  }, [repoPath]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus, refreshToken]);

  useEffect(() => {
    if (!selectedFile || !repoPath) {
      setDiffText('');
      return;
    }
    let cancelled = false;
    setLoadingDiff(true);
    window.api
      .gitGetWorkingDiff(repoPath, selectedFile.path, Boolean(selectedFile.staged), selectedFile.status)
      .then((d) => {
        if (!cancelled) setDiffText(d);
      })
      .finally(() => {
        if (!cancelled) setLoadingDiff(false);
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, selectedFile]);

  const handleRowClick = (e: React.MouseEvent, file: GitChangedFile, index: number) => {
    setSelectedFile(file);
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey && file.status !== 'D') {
      onPreviewSource?.(toAbsolutePath(file.path));
    }

    if (e.shiftKey && anchorIndexRef.current !== null) {
      const start = Math.min(anchorIndexRef.current, index);
      const end = Math.max(anchorIndexRef.current, index);
      const rangePaths = visibleOrderedFiles.slice(start, end + 1).map((f) => f.path);
      setSelectedPaths(new Set(rangePaths));
      return;
    }

    if (e.ctrlKey || e.metaKey) {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (next.has(file.path)) next.delete(file.path);
        else next.add(file.path);
        return next;
      });
      anchorIndexRef.current = index;
      return;
    }

    setSelectedPaths(new Set([file.path]));
    anchorIndexRef.current = index;
  };

  const handleCheckboxClick = (e: React.MouseEvent, filePath: string, index: number) => {
    e.stopPropagation();

    if (e.shiftKey && anchorIndexRef.current !== null) {
      const start = Math.min(anchorIndexRef.current, index);
      const end = Math.max(anchorIndexRef.current, index);
      const willCheck = !checked.has(filePath);
      setChecked((prev) => {
        const next = new Set(prev);
        for (let i = start; i <= end; i++) {
          if (visibleOrderedFiles[i]) {
            if (willCheck) next.add(visibleOrderedFiles[i].path);
            else next.delete(visibleOrderedFiles[i].path);
          }
        }
        return next;
      });
      return;
    }

    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
    anchorIndexRef.current = index;
  };

  const toggleAll = () => {
    if (checked.size === files.length) {
      setChecked(new Set());
    } else {
      setChecked(new Set(files.map((f) => f.path)));
    }
  };

  const resolveBatchTargets = (rightClickedFile: GitChangedFile): GitChangedFile[] => {
    // 1. If multiple rows are highlighted via Shift/Ctrl+Click and right-clicked row is among them
    if (selectedPaths.size > 1 && selectedPaths.has(rightClickedFile.path)) {
      return files.filter((f) => selectedPaths.has(f.path));
    }
    // 2. If multiple checkboxes are checked and right-clicked row is checked
    if (checked.size > 1 && checked.has(rightClickedFile.path)) {
      return files.filter((f) => checked.has(f.path));
    }
    // 3. Single file
    return [rightClickedFile];
  };

  const getHeaderActionPaths = (): string[] => {
    if (selectedPaths.size > 1) return Array.from(selectedPaths);
    if (checked.size > 0) return Array.from(checked);
    return selectedFile ? [selectedFile.path] : [];
  };

  const deleteMultipleFiles = async (targetPaths: string[]) => {
    if (targetPaths.length === 0) return;
    const msg =
      targetPaths.length === 1
        ? `确定删除文件 ${targetPaths[0]}（移至 Windows 回收站）吗？`
        : `确定批量删除选中的 ${targetPaths.length} 个文件（移至 Windows 回收站）吗？`;
    if (!window.confirm(msg)) return;

    setBusy(true);
    try {
      let okCount = 0;
      const errors: string[] = [];
      for (const rel of targetPaths) {
        const res = await window.api.deleteFile(toAbsolutePath(rel));
        if (res.ok) okCount++;
        else errors.push(`${getFileName(rel)}: ${res.error}`);
      }
      if (errors.length === 0) {
        onNotify(`已删除 ${okCount} 个文件（已移至回收站）`, 'success');
      } else {
        onNotify(`删除完成 ${okCount}/${targetPaths.length}，失败: ${errors[0]}`, 'error');
      }
      setSelectedPaths(new Set());
      onRepoMutated();
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async (andPush = false) => {
    const selectedCommitPaths = Array.from(checked);
    if (selectedCommitPaths.length === 0 && !amend) {
      onNotify('请至少勾选一个要提交的文件', 'error');
      return;
    }
    if (!commitMsg.trim()) {
      onNotify('请输入 Commit 提交信息', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await window.api.gitCommit(repoPath, commitMsg.trim(), selectedCommitPaths, amend);
      if (!res.ok) {
        onNotify(`提交失败: ${res.error}`, 'error');
        return;
      }
      setCommitMsg('');
      setAmend(false);
      onNotify('提交成功', 'success');

      if (andPush) {
        const pushRes = await window.api.gitPush(repoPath);
        if (pushRes.ok) {
          if (pushRes.mrUrl) {
            const url = pushRes.mrUrl;
            onNotify('推送成功', 'success', {
              label: '打开创建 MR / PR',
              onClick: () => window.api.openExternalUrl(url),
            });
          } else {
            onNotify('推送成功', 'success');
          }
        } else {
          onNotify(`推送失败: ${pushRes.error}`, 'error');
        }
      }
      onRepoMutated();
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async (targetPaths?: string[]) => {
    const paths = targetPaths ?? getHeaderActionPaths();
    if (paths.length === 0) return;
    if (!window.confirm(`确定撤销选中的 ${paths.length} 个文件的本地修改吗？此操作不可恢复！`)) {
      return;
    }
    setBusy(true);
    try {
      const res = await window.api.gitDiscardFiles(repoPath, paths);
      if (res.ok) {
        onNotify(`已撤销 ${paths.length} 个文件的改动`, 'success');
        setSelectedPaths(new Set());
        onRepoMutated();
      } else {
        onNotify(`撤销失败: ${res.error}`, 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAiGenerate = async (mode: 'commit' | 'summary') => {
    const cfg = loadAiConfig();
    const targetFiles = Array.from(checked);
    setAiBusy(true);
    onNotify(mode === 'commit' ? 'AI 正在分析变更并生成 Commit...' : 'AI 正在生成变更摘要...', 'info');
    try {
      const res = await window.api.aiGenerate(cfg, repoPath, targetFiles, mode);
      if (!res.ok || !res.content) {
        onNotify(res.error || 'AI 生成失败', 'error');
        return;
      }
      if (mode === 'commit') {
        setCommitMsg(res.content);
        onNotify('已生成 Commit 提交信息', 'success');
      } else {
        navigator.clipboard.writeText(res.content);
        onOpenDiff('✨ AI 变更摘要 / MR 描述（已自动复制到剪贴板）', res.content);
        onNotify('AI 变更摘要已生成并复制到剪贴板', 'success');
      }
    } finally {
      setAiBusy(false);
    }
  };

  const conflictFiles = useMemo(() => files.filter((f) => f.status === 'U'), [files]);

  const handleShelve = async () => {
    const msg = window.prompt('输入 Shelf / Stash 备注（可选）:', commitMsg || '');
    if (msg === null) return;
    setBusy(true);
    try {
      const res = await window.api.gitStashPush(repoPath, msg, true);
      if (res.ok) {
        onNotify('已暂存到 Shelf (Stash)', 'success');
        onRepoMutated();
      } else {
        onNotify(`Shelve 失败: ${res.error}`, 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleContextAction = async (
    action: string,
    file: GitChangedFile,
    targets: GitChangedFile[]
  ) => {
    setCtxMenu(null);
    const fullPath = toAbsolutePath(file.path);
    const targetPaths = targets.map((t) => t.path);

    if (action === 'jump') {
      if (file.status === 'D') {
        onNotify('该文件已被删除，无法跳转到源码', 'error');
        return;
      }
      onJumpToSource(fullPath);
      return;
    }

    if (action === 'history') {
      onShowFileHistory(fullPath);
      return;
    }

    if (action === 'diff-tab') {
      const diff = await window.api.gitGetWorkingDiff(repoPath, file.path, Boolean(file.staged), file.status);
      onOpenDiff(`${file.path} (${file.status})`, diff);
      return;
    }

    if (action === 'copy-rel') {
      navigator.clipboard.writeText(targetPaths.join('\n'));
      onNotify(
        targetPaths.length > 1
          ? `已复制 ${targetPaths.length} 个相对路径`
          : `已复制相对路径: ${file.path}`,
        'info'
      );
      return;
    }

    if (action === 'copy-abs') {
      navigator.clipboard.writeText(targetPaths.map(toAbsolutePath).join('\n'));
      onNotify(
        targetPaths.length > 1 ? `已复制 ${targetPaths.length} 个绝对路径` : '已复制绝对路径',
        'info'
      );
      return;
    }

    if (action === 'reveal') {
      await window.api.revealInExplorer(fullPath);
      return;
    }

    if (action === 'stage') {
      const res = await window.api.gitStageFiles(repoPath, targetPaths);
      if (res.ok) {
        onNotify(`已暂存 (Add to VCS) ${targetPaths.length} 个文件`, 'success');
        onRepoMutated();
      } else {
        onNotify(`Add 失败: ${res.error}`, 'error');
      }
      return;
    }

    if (action === 'unstage') {
      const res = await window.api.gitUnstageFiles(repoPath, targetPaths);
      if (res.ok) {
        onNotify(`已取消暂存 ${targetPaths.length} 个文件`, 'success');
        onRepoMutated();
      } else {
        onNotify(`Unstage 失败: ${res.error}`, 'error');
      }
      return;
    }

    if (action === 'rollback') {
      await handleRollback(targetPaths);
      return;
    }

    if (action === 'delete') {
      await deleteMultipleFiles(targetPaths);
      return;
    }

    if (action === 'gitignore') {
      let okCount = 0;
      for (const p of targetPaths) {
        const res = await window.api.appendGitignore(repoPath, p);
        if (res.ok) okCount++;
      }
      onNotify(`已添加 ${okCount} 项到 .gitignore`, 'success');
      onRepoMutated();
      return;
    }

    if (action === 'shelve') {
      await handleShelve();
      return;
    }

    if (action === 'refresh') {
      await loadStatus();
    }
  };

  const batchCountLabel = (n: number) => (n > 1 ? ` (${n} 个文件)` : '');

  const fileTree = useMemo(() => buildCompactFileTree(files), [files]);

  // Flat ordered list matching visual order in tree mode so Shift+Click range selection works intuitively!
  const visibleOrderedFiles = useMemo(() => {
    if (viewMode === 'flat') return files;
    const out: GitChangedFile[] = [];
    const visit = (nodes: FileTreeNode[]) => {
      for (const n of nodes) {
        if (n.isFolder) {
          if (!collapsedDirs.has(n.id)) visit(n.children);
        } else if (n.file) {
          out.push(n.file);
        }
      }
    };
    visit(fileTree);
    return out;
  }, [viewMode, files, fileTree, collapsedDirs]);

  const indexByPath = useMemo(() => {
    const m = new Map<string, number>();
    visibleOrderedFiles.forEach((f, i) => m.set(f.path, i));
    return m;
  }, [visibleOrderedFiles]);

  const toggleViewMode = () => {
    const next = viewMode === 'tree' ? 'flat' : 'tree';
    setViewMode(next);
    localStorage.setItem(CHANGES_VIEW_MODE_KEY, next);
  };

  const toggleFolderCheck = (folderPaths: string[]) => {
    const allChecked = folderPaths.every((p) => checked.has(p));
    setChecked((prev) => {
      const next = new Set(prev);
      for (const p of folderPaths) {
        if (allChecked) next.delete(p);
        else next.add(p);
      }
      return next;
    });
  };

  const toggleDirCollapse = (dirId: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirId)) next.delete(dirId);
      else next.add(dirId);
      return next;
    });
  };

  const renderFileRow = (f: GitChangedFile, paddingLeft: number, showDirPath: boolean) => {
    const idx = indexByPath.get(f.path) ?? 0;
    const isHighlighted = selectedPaths.has(f.path);
    const isPrimary = selectedFile?.path === f.path;

    return (
      <div
        key={f.path}
        className={`tree-row ${isHighlighted || isPrimary ? 'selected' : ''}`}
        style={{
          paddingLeft,
          background: isHighlighted || isPrimary ? 'var(--bg-selected)' : undefined,
        }}
        onClick={(e) => handleRowClick(e, f, idx)}
        onDoubleClick={() => {
          if (f.status !== 'D') onJumpToSource(toAbsolutePath(f.path));
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setSelectedFile(f);
          const targets = resolveBatchTargets(f);
          const menuW = 225;
          const menuH = 380;
          const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
          const y = Math.min(e.clientY, window.innerHeight - menuH - 8);
          setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), file: f, targets });
        }}
        title={`${f.path} · 支持 Shift/Ctrl+点选批量操作 · 双击跳转源码 · 右键菜单`}
      >
        <input
          type="checkbox"
          checked={checked.has(f.path)}
          onChange={() => {}}
          onClick={(e) => handleCheckboxClick(e, f.path, idx)}
        />
        <span
          className={`git-status-${f.status}`}
          style={{ width: 14, fontWeight: 700, fontSize: 11, flexShrink: 0 }}
        >
          {f.status}
        </span>
        <FileCode2 size={13} color="#64748b" style={{ flexShrink: 0 }} />
        <span className={`tree-label git-status-${f.status}`}>{getFileName(f.path)}</span>
        {showDirPath && getDirName(f.path) && (
          <span
            style={{
              fontSize: 11,
              color: 'var(--text-muted)',
              marginLeft: 4,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {getDirName(f.path)}
          </span>
        )}
      </div>
    );
  };

  const renderTreeNodes = (nodes: FileTreeNode[], depth: number): React.ReactNode => {
    return nodes.map((node) => {
      if (!node.isFolder && node.file) {
        return renderFileRow(node.file, 10 + depth * 15, false);
      }
      const isCollapsed = collapsedDirs.has(node.id);
      const checkedCount = node.filePaths.filter((p) => checked.has(p)).length;
      const allChecked = checkedCount === node.filePaths.length && node.filePaths.length > 0;
      const someChecked = checkedCount > 0 && checkedCount < node.filePaths.length;

      return (
        <React.Fragment key={node.id}>
          <div
            className="tree-row"
            style={{ paddingLeft: 6 + depth * 15 }}
            onClick={() => toggleDirCollapse(node.id)}
            title={`${node.label} (${node.filePaths.length} 个变更文件)`}
          >
            <span style={{ width: 14, display: 'inline-flex', flexShrink: 0 }}>
              {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
            </span>
            <input
              type="checkbox"
              checked={allChecked}
              ref={(el) => {
                if (el) el.indeterminate = someChecked;
              }}
              onChange={() => {}}
              onClick={(e) => {
                e.stopPropagation();
                toggleFolderCheck(node.filePaths);
              }}
            />
            {isCollapsed ? (
              <Folder size={13} color="#ca8a04" style={{ flexShrink: 0 }} />
            ) : (
              <FolderOpen size={13} color="#eab308" style={{ flexShrink: 0 }} />
            )}
            <span className="tree-label" style={{ fontWeight: 500 }}>
              {node.label}
            </span>
            <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 4, flexShrink: 0 }}>
              {node.filePaths.length} files
            </span>
          </div>
          {!isCollapsed && renderTreeNodes(node.children, depth + 1)}
        </React.Fragment>
      );
    });
  };

  return (
    <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
      {/* Left: File checkboxes + Commit box */}
      <div
        style={{
          width: leftWidth,
          minWidth: 240,
          flexShrink: 0,
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-surface)',
        }}
      >
        <div className="pane-header" style={{ height: 28 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={files.length > 0 && checked.size === files.length}
              onChange={toggleAll}
            />
            <span>
              Changes ({files.length})
              {selectedPaths.size > 1 ? ` · 已选 ${selectedPaths.size}` : ''}
            </span>
          </label>

          <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
            <button
              className={`toolbar-btn ${viewMode === 'tree' ? 'active' : ''}`}
              style={{ height: 22, padding: '0 5px' }}
              title={viewMode === 'tree' ? '当前：目录树视图（点击切换为平铺列表）' : '当前：平铺列表（点击切换为目录树视图）'}
              onClick={toggleViewMode}
            >
              {viewMode === 'tree' ? <FolderTree size={13} /> : <List size={13} />}
            </button>
            <button
              className="toolbar-btn"
              style={{ height: 22, padding: '0 5px' }}
              title="Shelve (Git Stash)"
              disabled={busy || files.length === 0}
              onClick={handleShelve}
            >
              <Archive size={13} />
            </button>
            <button
              className="toolbar-btn"
              style={{ height: 22, padding: '0 5px' }}
              title="Rollback 撤销选中/勾选文件"
              disabled={busy || getHeaderActionPaths().length === 0}
              onClick={() => handleRollback()}
            >
              <RotateCcw size={13} />
            </button>
            <button
              className="toolbar-btn"
              style={{ height: 22, padding: '0 5px' }}
              title="批量删除选中/勾选文件（移至回收站）"
              disabled={busy || getHeaderActionPaths().length === 0}
              onClick={() => deleteMultipleFiles(getHeaderActionPaths())}
            >
              <Trash2 size={13} color="#d93025" />
            </button>
            <button
              className="toolbar-btn"
              style={{ height: 22, padding: '0 5px' }}
              title="刷新本地变更"
              onClick={loadStatus}
            >
              <RefreshCw size={12} />
            </button>
          </div>
        </div>

        {conflictFiles.length > 0 && (
          <div
            style={{
              padding: '5px 10px',
              background: 'var(--diff-del-bg)',
              borderBottom: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 11.5,
              color: 'var(--status-conflict)',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
              <AlertTriangle size={13} /> 检测到 {conflictFiles.length} 个合并冲突文件
            </span>
            <button
              className="toolbar-btn primary"
              style={{ height: 21, padding: '0 8px', fontSize: 11 }}
              onClick={() => setConflictFile(conflictFiles[0].path)}
            >
              <GitMerge size={11} /> 三方合并解决
            </button>
          </div>
        )}

        <div
          className="tree-scroll"
          tabIndex={0}
          style={{ flex: 1, outline: 'none' }}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
              const paths =
                selectedPaths.size > 0
                  ? Array.from(selectedPaths)
                  : selectedFile
                  ? [selectedFile.path]
                  : [];
              if (paths.length > 0) {
                e.preventDefault();
                const absList = paths.map(toAbsolutePath);
                navigator.clipboard.writeText(absList.join('\n'));
                onNotify(
                  absList.length > 1
                    ? `已复制 ${absList.length} 个文件绝对路径`
                    : `已复制路径: ${absList[0]}`,
                  'info'
                );
              }
            }
          }}
        >
          {files.length === 0 ? (
            <div className="empty-state" style={{ fontSize: 12 }}>
              工作区干净，暂无未提交改动
            </div>
          ) : viewMode === 'tree' ? (
            renderTreeNodes(fileTree, 0)
          ) : (
            files.map((f) => renderFileRow(f, 10, true))
          )}
        </div>

        {/* Commit Message Area */}
        <div
          style={{
            borderTop: '1px solid var(--border-color)',
            padding: 8,
            background: 'var(--bg-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <textarea
            className="idea-input"
            style={{
              height: 64,
              padding: '6px 8px',
              resize: 'none',
              fontFamily: 'var(--font-ui)',
              lineHeight: 1.4,
            }}
            placeholder="Commit message..."
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                handleCommit(false);
              }
            }}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={amend} onChange={(e) => setAmend(e.target.checked)} />
                Amend
              </label>
              <button
                className="toolbar-btn outlined"
                style={{ height: 23, padding: '0 6px', fontSize: 11, color: '#7c3aed' }}
                disabled={aiBusy || files.length === 0}
                onClick={() => handleAiGenerate('commit')}
                title="AI 根据勾选文件 Diff 一键生成 Commit Message"
              >
                <Sparkles size={11} /> AI Commit
              </button>
              <button
                className="toolbar-btn outlined"
                style={{ height: 23, padding: '0 6px', fontSize: 11, color: '#7c3aed' }}
                disabled={aiBusy || files.length === 0}
                onClick={() => handleAiGenerate('summary')}
                title="AI 生成结构化 MR 变更摘要并复制到剪贴板"
              >
                AI 摘要
              </button>
            </div>
            <div style={{ display: 'flex', gap: 5 }}>
              <button
                className="toolbar-btn primary"
                disabled={busy}
                onClick={() => handleCommit(false)}
              >
                <Check size={13} /> Commit
              </button>
              <button
                className="toolbar-btn outlined"
                disabled={busy}
                onClick={() => handleCommit(true)}
              >
                <Send size={12} /> Push
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="resizer-v" onMouseDown={startLeftResize} />

      {/* Right: Live Diff (editable right side!) */}
      <DiffViewer
        title={selectedFile ? `${selectedFile.path} (${selectedFile.status})` : '选择左侧文件查看差异'}
        diffText={diffText}
        loading={loadingDiff}
        editableFilePath={selectedFile && selectedFile.status !== 'D' ? toAbsolutePath(selectedFile.path) : null}
        onFileSaved={(savedPath) => {
          onNotify('文件已保存并刷新对比', 'success');
          onDiffFileSaved?.(savedPath);
          onRepoMutated();
        }}
      />

      {/* IDEA-style Local Changes Context Menu */}
      {ctxMenu && (
        <div
          className="context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y, minWidth: 220 }}
          onClick={(e) => e.stopPropagation()}
        >
          {ctxMenu.file.status === 'U' && (
            <>
              <button
                className="context-menu-item"
                style={{ color: 'var(--status-conflict)', fontWeight: 600 }}
                onClick={() => {
                  const p = ctxMenu.file.path;
                  setCtxMenu(null);
                  setConflictFile(p);
                }}
              >
                <GitMerge size={13} />
                三方合并解决冲突 (3-Way Merge)...
              </button>
              <div className="context-menu-sep" />
            </>
          )}
          <button
            className="context-menu-item"
            onClick={() => handleContextAction('rollback', ctxMenu.file, ctxMenu.targets)}
          >
            <RotateCcw size={13} />
            Rollback{batchCountLabel(ctxMenu.targets.length)}...
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleContextAction('diff-tab', ctxMenu.file, ctxMenu.targets)}
          >
            <FileDiff size={13} />
            Show Diff in Upper Tab
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleContextAction('jump', ctxMenu.file, ctxMenu.targets)}
          >
            <Pencil size={13} />
            Jump to Source
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleContextAction('history', ctxMenu.file, ctxMenu.targets)}
          >
            <History size={13} />
            Show File History
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item"
            onClick={() => handleContextAction('copy-rel', ctxMenu.file, ctxMenu.targets)}
          >
            <Copy size={13} />
            Copy Relative Path{batchCountLabel(ctxMenu.targets.length)}
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleContextAction('copy-abs', ctxMenu.file, ctxMenu.targets)}
          >
            <Copy size={13} />
            Copy Absolute Path{batchCountLabel(ctxMenu.targets.length)}
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleContextAction('reveal', ctxMenu.file, ctxMenu.targets)}
          >
            <FolderOpen size={13} />
            Reveal in Explorer
          </button>

          <div className="context-menu-sep" />

          {ctxMenu.file.staged && ctxMenu.targets.length === 1 ? (
            <button
              className="context-menu-item"
              onClick={() => handleContextAction('unstage', ctxMenu.file, ctxMenu.targets)}
            >
              <MinusCircle size={13} />
              Unstage (Git Reset)
            </button>
          ) : (
            <button
              className="context-menu-item"
              onClick={() => handleContextAction('stage', ctxMenu.file, ctxMenu.targets)}
            >
              <PlusCircle size={13} />
              Add to VCS{batchCountLabel(ctxMenu.targets.length)}
            </button>
          )}

          {ctxMenu.targets.some((t) => t.status === '?') && (
            <button
              className="context-menu-item"
              onClick={() => handleContextAction('gitignore', ctxMenu.file, ctxMenu.targets)}
            >
              <EyeOff size={13} />
              Add to .gitignore{batchCountLabel(ctxMenu.targets.length)}
            </button>
          )}

          <button
            className="context-menu-item danger"
            onClick={() => handleContextAction('delete', ctxMenu.file, ctxMenu.targets)}
          >
            <Trash2 size={13} />
            Delete{batchCountLabel(ctxMenu.targets.length)}...
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item"
            onClick={() => handleContextAction('shelve', ctxMenu.file, ctxMenu.targets)}
          >
            <Archive size={13} />
            Shelve Changes...
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleContextAction('refresh', ctxMenu.file, ctxMenu.targets)}
          >
            <RefreshCw size={13} />
            Refresh
          </button>
        </div>
      )}
      <MergeConflictModal
        open={Boolean(conflictFile)}
        repoPath={repoPath}
        filePath={conflictFile}
        onClose={() => setConflictFile(null)}
        onResolved={onRepoMutated}
        onNotify={onNotify}
      />
    </div>
  );
};
