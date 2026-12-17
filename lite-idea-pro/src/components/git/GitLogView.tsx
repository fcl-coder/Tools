import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  Folder,
  FolderOpen,
  FolderTree,
  GitBranch as GitBranchIcon,
  GitCommitHorizontal,
  GitMerge,
  List,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { GitBranch, GitChangedFile, GitCommit } from '../../types/ipc';
import {
  buildBranchTree,
  buildCompactFileTree,
  BranchTreeNode,
  FileTreeNode,
  formatIdeaDate,
  getDirName,
  getFileName,
} from '../../utils/format';
import { computeCommitGraph, CommitGraphRow } from '../../utils/commitGraph';

interface GitLogViewProps {
  repoPath: string;
  refreshToken: number;
  externalPathFilter?: { path: string; nonce: number } | null;
  onOpenDiff: (title: string, diffText: string, fullFilePath?: string) => void;
  onRepoMutated: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error', action?: { label: string; onClick: () => void }) => void;
  onLogTitleChange?: (title: string) => void;
}

const ROW_HEIGHT = 24;
const LANE_WIDTH = 14;
const GRAPH_PAD_X = 10;

const CommitGraphSvg: React.FC<{ row: CommitGraphRow; totalLanes: number }> = ({ row, totalLanes }) => {
  const lanes = Math.max(2, Math.min(totalLanes, 10));
  const width = GRAPH_PAD_X * 2 + lanes * LANE_WIDTH;
  const midY = ROW_HEIGHT / 2;
  const cx = (lane: number) => GRAPH_PAD_X + Math.min(lane, lanes - 1) * LANE_WIDTH;

  return (
    <svg width={width} height={ROW_HEIGHT} style={{ flexShrink: 0, display: 'block' }}>
      {row.incoming.map((seg, i) => {
        const x1 = cx(seg.fromLane);
        const x2 = cx(seg.toLane);
        if (x1 === x2) {
          return <line key={`in-${i}`} x1={x1} y1={0} x2={x2} y2={midY} stroke={seg.color} strokeWidth={1.7} />;
        }
        return (
          <path
            key={`in-${i}`}
            d={`M ${x1} 0 C ${x1} ${midY * 0.65}, ${x2} ${midY * 0.35}, ${x2} ${midY}`}
            fill="none"
            stroke={seg.color}
            strokeWidth={1.7}
          />
        );
      })}
      {row.outgoing.map((seg, i) => {
        const x1 = cx(seg.fromLane);
        const x2 = cx(seg.toLane);
        if (x1 === x2) {
          return <line key={`out-${i}`} x1={x1} y1={midY} x2={x2} y2={ROW_HEIGHT} stroke={seg.color} strokeWidth={1.7} />;
        }
        return (
          <path
            key={`out-${i}`}
            d={`M ${x1} ${midY} C ${x1} ${midY + midY * 0.65}, ${x2} ${midY + midY * 0.35}, ${x2} ${ROW_HEIGHT}`}
            fill="none"
            stroke={seg.color}
            strokeWidth={1.7}
          />
        );
      })}
      <circle cx={cx(row.lane)} cy={midY} r={3.6} fill={row.color} stroke="#ffffff" strokeWidth={1.2} />
    </svg>
  );
};

export const GitLogView: React.FC<GitLogViewProps> = ({
  repoPath,
  refreshToken,
  externalPathFilter,
  onOpenDiff,
  onRepoMutated,
  onNotify,
  onLogTitleChange,
}) => {
  const [branches, setBranches] = useState<GitBranch[]>([]);
  const [currentBranch, setCurrentBranch] = useState('');
  const [currentUser, setCurrentUser] = useState<{ name: string; email: string }>({ name: '', email: '' });
  const [branchSearch, setBranchSearch] = useState('');
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(
    new Set(['__LOCAL__', '__REMOTE__', '__REMOTE_origin'])
  );

  // Filters
  const [selectedBranch, setSelectedBranch] = useState<string>('__ALL__');
  const [userFilter, setUserFilter] = useState<string>('');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [queryText, setQueryText] = useState<string>('');
  const [pathFilter, setPathFilter] = useState<string>('');
  const [showPathInput, setShowPathInput] = useState(false);

  // Commits & selection + Virtual scrolling state
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingLog, setLoadingLog] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(500);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const [selectedCommit, setSelectedCommit] = useState<GitCommit | null>(null);
  const [commitFiles, setCommitFiles] = useState<GitChangedFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [filesTreeMode, setFilesTreeMode] = useState(true);
  const [collapsedCommitDirs, setCollapsedCommitDirs] = useState<Set<string>>(new Set());

  // Context menu for branch & commit actions
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; branch: GitBranch } | null>(null);
  const [commitCtxMenu, setCommitCtxMenu] = useState<{ x: number; y: number; commit: GitCommit } | null>(null);

  // Resizable pane sizes
  const [branchesWidth, setBranchesWidth] = useState(245);
  const [detailsWidth, setDetailsWidth] = useState(340);
  const [commitDetailsHeight, setCommitDetailsHeight] = useState(150);

  const startHorizontalDrag = (
    e: React.MouseEvent,
    startVal: number,
    setter: (v: number) => void,
    min: number,
    max: number,
    invert = false
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    const onMove = (ev: MouseEvent) => {
      const delta = invert ? startX - ev.clientX : ev.clientX - startX;
      setter(Math.max(min, Math.min(max, startVal + delta)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startDetailsHeightDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = commitDetailsHeight;
    const onMove = (ev: MouseEvent) => {
      setCommitDetailsHeight(Math.max(85, Math.min(420, startH + (startY - ev.clientY))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Apply external File History path filter when triggered from Project tree or Local Changes
  useEffect(() => {
    if (!externalPathFilter) return;
    setPathFilter(externalPathFilter.path);
    setShowPathInput(true);
    setSelectedBranch('__ALL__');
  }, [externalPathFilter]);

  // Reset branch filter when switching repo
  useEffect(() => {
    setSelectedBranch('__ALL__');
    setSelectedCommit(null);
    setCommitFiles([]);
    setSelectedFilePath(null);
  }, [repoPath]);

  // Update Log tab title like IDEA: "Log: on master by me"
  useEffect(() => {
    if (!onLogTitleChange) return;
    const parts: string[] = [];
    if (selectedBranch && selectedBranch !== '__ALL__') {
      parts.push(`on ${selectedBranch === 'HEAD' ? currentBranch || 'HEAD' : selectedBranch}`);
    }
    if (userFilter) {
      parts.push(`by ${userFilter === currentUser.name ? 'me' : userFilter}`);
    }
    onLogTitleChange(parts.length > 0 ? `Log: ${parts.join(' ')}` : 'Log');
  }, [selectedBranch, userFilter, currentBranch, currentUser.name, onLogTitleChange]);

  const loadMeta = useCallback(async () => {
    if (!repoPath) return;
    const [brRes, userRes] = await Promise.all([
      window.api.gitGetBranches(repoPath),
      window.api.gitGetCurrentUser(repoPath),
    ]);
    setBranches(brRes.branches);
    setCurrentBranch(brRes.currentBranch);
    setCurrentUser(userRes);
  }, [repoPath]);

  const loadCommits = useCallback(
    async (skip = 0, append = false) => {
      if (!repoPath) return;
      setLoadingLog(true);
      try {
        const res = await window.api.gitGetLog({
          repoPath,
          branch: selectedBranch === '__ALL__' ? undefined : selectedBranch,
          user: userFilter || undefined,
          query: queryText || undefined,
          dateSince: dateFilter || undefined,
          pathFilter: pathFilter || undefined,
          limit: 500,
          skip,
        });
        setCommits((prev) => (append ? [...prev, ...res.commits] : res.commits));
        setHasMore(res.hasMore);
        if (!append && res.commits.length > 0) {
          setSelectedCommit((prev) =>
            prev && res.commits.some((c) => c.hash === prev.hash) ? prev : res.commits[0]
          );
        } else if (!append) {
          setSelectedCommit(null);
          setCommitFiles([]);
        }
      } finally {
        setLoadingLog(false);
      }
    },
    [repoPath, selectedBranch, userFilter, queryText, dateFilter, pathFilter]
  );

  useEffect(() => {
    loadMeta();
    if (!repoPath) return;
    let cancelled = false;
    window.api.gitBackgroundFetch(repoPath).then((res) => {
      if (!cancelled && res.changed) {
        loadMeta();
        loadCommits(0, false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadMeta, loadCommits, repoPath, refreshToken]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadCommits(0, false);
    }, 120);
    return () => clearTimeout(timer);
  }, [loadCommits, refreshToken]);

  useEffect(() => {
    if (!selectedCommit || !repoPath) {
      setCommitFiles([]);
      return;
    }
    let cancelled = false;
    setLoadingFiles(true);
    setSelectedFilePath(null);
    window.api
      .gitGetCommitFiles(repoPath, selectedCommit.hash)
      .then((files) => {
        if (!cancelled) setCommitFiles(files);
      })
      .finally(() => {
        if (!cancelled) setLoadingFiles(false);
      });
    return () => {
      cancelled = true;
    };
  }, [repoPath, selectedCommit?.hash]);

  useEffect(() => {
    const close = () => {
      setCtxMenu(null);
      setCommitCtxMenu(null);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const filteredBranches = useMemo(() => {
    const q = branchSearch.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter((b) => b.fullName.toLowerCase().includes(q));
  }, [branches, branchSearch]);

  const localTree = useMemo(
    () => buildBranchTree(filteredBranches.filter((b) => !b.isRemote), 'local'),
    [filteredBranches]
  );

  const remoteGroups = useMemo(() => {
    const remotes = new Map<string, GitBranch[]>();
    for (const b of filteredBranches.filter((x) => x.isRemote)) {
      const rName = b.remoteName || 'origin';
      if (!remotes.has(rName)) remotes.set(rName, []);
      remotes.get(rName)!.push(b);
    }
    return Array.from(remotes.entries()).map(([remoteName, list]) => ({
      remoteName,
      tree: buildBranchTree(list, `remote/${remoteName}`),
    }));
  }, [filteredBranches]);

  const graphRows = useMemo(() => computeCommitGraph(commits), [commits]);
  const commitFilesTree = useMemo(() => buildCompactFileTree(commitFiles), [commitFiles]);
  const maxGraphLanes = useMemo(
    () => graphRows.reduce((acc, r) => Math.max(acc, r.maxLanes), 2),
    [graphRows]
  );

  // Measure virtual scroll viewport height on resize
  useEffect(() => {
    const el = listScrollRef.current;
    if (!el) return;
    const update = () => setViewportH(el.clientHeight || 500);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const OVERSCAN = 12;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(viewportH / ROW_HEIGHT) + OVERSCAN * 2;
  const endIdx = Math.min(graphRows.length, startIdx + visibleCount);
  const visibleGraphRows = graphRows.slice(startIdx, endIdx);
  const topSpacer = startIdx * ROW_HEIGHT;
  const bottomSpacer = Math.max(0, (graphRows.length - endIdx) * ROW_HEIGHT);

  const toggleFolder = (id: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBranchAction = async (action: string, branch: GitBranch) => {
    setCtxMenu(null);
    if (action === 'update') {
      onNotify(`正在更新分支 ${branch.fullName}...`, 'info');
      const res = await window.api.gitUpdateBranch(repoPath, branch);
      if (res.ok) {
        onNotify(`更新分支 ${branch.fullName} 成功`, 'success');
        onRepoMutated();
      } else {
        onNotify(`更新失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'push') {
      onNotify(`正在推送分支 ${branch.fullName}...`, 'info');
      const res = await window.api.gitPushBranch(repoPath, branch);
      if (res.ok) {
        if (res.mrUrl) {
          const url = res.mrUrl;
          onNotify(`推送分支 ${branch.fullName} 成功`, 'success', {
            label: '打开创建 MR / PR',
            onClick: () => window.api.openExternalUrl(url),
          });
        } else {
          onNotify(`推送分支 ${branch.fullName} 成功`, 'success');
        }
        onRepoMutated();
      } else {
        onNotify(`推送失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'create-mr') {
      const url = await window.api.gitGetCreateMrUrl(repoPath, branch.name);
      if (url) {
        await window.api.openExternalUrl(url);
      } else {
        onNotify('未找到 origin 远端仓库地址', 'error');
      }
      return;
    }
    if (action === 'fetch') {
      onNotify('正在执行 Git Fetch...', 'info');
      const res = await window.api.gitFetch(repoPath);
      if (res.ok) {
        onNotify('Git Fetch 成功', 'success');
        onRepoMutated();
      } else {
        onNotify(`Fetch 失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'filter') {
      setSelectedBranch(branch.fullName);
      return;
    }
    if (action === 'checkout') {
      const target = branch.fullName;
      const createLocal = branch.isRemote ? branch.name : undefined;
      const res = await window.api.gitCheckout(repoPath, target, createLocal);
      if (res.ok) {
        onNotify(`已切换到分支 ${branch.name}`, 'success');
        onRepoMutated();
      } else if (res.error && /would be overwritten by checkout/i.test(res.error)) {
        const useSmart = window.confirm(
          `当前工作区有未提交改动会与目标分支 ${branch.name} 冲突。\n\n是否执行 Smart Checkout（像 IDEA 一样自动暂存改动 -> 切换分支 -> 自动恢复改动）？`
        );
        if (useSmart) {
          onNotify(`正在执行 Smart Checkout -> ${branch.name}...`, 'info');
          const smartRes = await window.api.gitSmartCheckout(repoPath, target, createLocal);
          if (smartRes.ok) {
            onNotify(
              smartRes.warning || `Smart Checkout 成功，已切换到 ${branch.name}`,
              smartRes.warning ? 'info' : 'success'
            );
            onRepoMutated();
          } else {
            onNotify(`Smart Checkout 失败: ${smartRes.error}`, 'error');
          }
        }
      } else {
        onNotify(`切换分支失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'new-branch') {
      const newName = window.prompt(`基于 ${branch.fullName} 创建新分支名:`, '');
      if (!newName || !newName.trim()) return;
      const res = await window.api.gitCheckout(repoPath, branch.fullName, newName.trim());
      if (res.ok) {
        onNotify(`已创建并切换到分支 ${newName.trim()}`, 'success');
        onRepoMutated();
      } else {
        onNotify(`创建分支失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'merge') {
      const res = await window.api.gitMerge(repoPath, branch.fullName);
      if (res.ok) {
        onNotify(`已合并 ${branch.fullName} 到当前分支`, 'success');
        onRepoMutated();
      } else {
        onNotify(`合并失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'delete') {
      if (!window.confirm(`确定删除本地分支 ${branch.fullName} 吗？`)) return;
      const res = await window.api.gitDeleteBranch(repoPath, branch.fullName, false);
      if (res.ok) {
        onNotify(`已删除分支 ${branch.fullName}`, 'success');
        onRepoMutated();
      } else {
        onNotify(`删除分支失败: ${res.error}`, 'error');
      }
    }
  };

  const handleCommitAction = async (action: string, commit: GitCommit) => {
    setCommitCtxMenu(null);
    if (action === 'copy-hash') {
      navigator.clipboard.writeText(commit.hash);
      onNotify(`已复制 Commit Hash: ${commit.shortHash}`, 'info');
      return;
    }
    if (action === 'copy-msg') {
      const full = commit.body ? `${commit.subject}\n\n${commit.body}` : commit.subject;
      navigator.clipboard.writeText(full);
      onNotify('已复制提交信息', 'info');
      return;
    }
    if (action === 'cherry-pick') {
      if (!window.confirm(`确定将提交 ${commit.shortHash} (${commit.subject}) Cherry-Pick 到当前分支吗？`)) return;
      const res = await window.api.gitCherryPick(repoPath, commit.hash);
      if (res.ok) {
        onNotify(`Cherry-Pick ${commit.shortHash} 成功`, 'success');
        onRepoMutated();
      } else {
        onNotify(`Cherry-Pick 失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'revert') {
      if (!window.confirm(`确定 Revert 撤销提交 ${commit.shortHash} (${commit.subject}) 吗？`)) return;
      const res = await window.api.gitRevertCommit(repoPath, commit.hash);
      if (res.ok) {
        onNotify(`Revert ${commit.shortHash} 成功`, 'success');
        onRepoMutated();
      } else {
        onNotify(`Revert 失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'new-branch') {
      const name = window.prompt(`基于提交 ${commit.shortHash} 创建新分支:`, '');
      if (!name || !name.trim()) return;
      const res = await window.api.gitCheckout(repoPath, commit.hash, name.trim());
      if (res.ok) {
        onNotify(`已基于 ${commit.shortHash} 创建并切换到分支 ${name.trim()}`, 'success');
        onRepoMutated();
      } else {
        onNotify(`创建分支失败: ${res.error}`, 'error');
      }
      return;
    }
    if (action === 'reset-soft' || action === 'reset-mixed' || action === 'reset-hard') {
      const mode = action.replace('reset-', '') as 'soft' | 'mixed' | 'hard';
      const warn =
        mode === 'hard'
          ? `⚠️ 危险操作：Hard Reset 会永久丢弃 ${commit.shortHash} 之后的所有本地改动和提交！确定继续吗？`
          : `确定将当前分支 Reset (${mode}) 到 ${commit.shortHash} (${commit.subject}) 吗？`;
      if (!window.confirm(warn)) return;
      const res = await window.api.gitResetToCommit(repoPath, commit.hash, mode);
      if (res.ok) {
        onNotify(`Reset (--${mode}) 到 ${commit.shortHash} 成功`, 'success');
        onRepoMutated();
      } else {
        onNotify(`Reset 失败: ${res.error}`, 'error');
      }
    }
  };

  const handleOpenCommitFileDiff = async (file: GitChangedFile) => {
    if (!selectedCommit) return;
    setSelectedFilePath(file.path);
    const diff = await window.api.gitGetCommitFileDiff(
      repoPath,
      selectedCommit.hash,
      file.path,
      file.oldPath
    );
    const sep = repoPath.includes('\\') ? '\\' : '/';
    const fullPath = `${repoPath.replace(/[\\/]+$/, '')}${sep}${file.path.replace(/\//g, sep)}`;
    onOpenDiff(`${file.path} (${selectedCommit.shortHash})`, diff, fullPath);
  };

  const renderBranchNodes = (nodes: BranchTreeNode[], depth: number): React.ReactNode => {
    return nodes.map((node) => {
      if (node.isFolder) {
        const isOpen = branchSearch.trim().length > 0 || expandedFolders.has(node.id);
        return (
          <React.Fragment key={node.id}>
            <div
              className="tree-row"
              style={{ paddingLeft: `${8 + depth * 14}px` }}
              onClick={() => toggleFolder(node.id)}
            >
              {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Folder size={13} color="#94a3b8" />
              <span className="tree-label">{node.label}</span>
            </div>
            {isOpen && renderBranchNodes(node.children, depth + 1)}
          </React.Fragment>
        );
      }

      const br = node.branch!;
      const isSelected = selectedBranch === br.fullName;
      return (
        <div
          key={node.id}
          className={`tree-row ${isSelected ? 'selected-strong' : ''}`}
          style={{ paddingLeft: `${22 + depth * 14}px` }}
          onClick={() => setSelectedBranch(br.fullName)}
          onContextMenu={(e) => {
            e.preventDefault();
            const menuW = 215;
            const menuH = 310;
            const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
            const y = Math.min(e.clientY, window.innerHeight - menuH - 8);
            setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), branch: br });
          }}
          title={`${br.fullName} (${br.hash}) · 右键更多操作`}
        >
          {br.isCurrent ? (
            <Star size={12} color="#eab308" fill="#eab308" style={{ flexShrink: 0 }} />
          ) : (
            <Tag size={12} color={isSelected ? '#fff' : '#64748b'} style={{ flexShrink: 0 }} />
          )}
          <span className="tree-label" style={{ fontWeight: br.isCurrent ? 600 : 400 }}>
            {node.label}
          </span>

          {!br.isRemote && ((br.behind ?? 0) > 0 || (br.ahead ?? 0) > 0) && (
            <span
              style={{
                marginLeft: 'auto',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                fontWeight: 600,
                flexShrink: 0,
              }}
            >
              {(br.behind ?? 0) > 0 && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 1,
                    color: isSelected ? '#bfdbfe' : '#2563eb',
                  }}
                  title={`落后远端 ${br.behind} 个提交（可 Update / Pull 更新）`}
                >
                  <ArrowDownToLine size={11} />
                  {br.behind}
                </span>
              )}
              {(br.ahead ?? 0) > 0 && (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 1,
                    color: isSelected ? '#bbf7d0' : '#067d17',
                  }}
                  title={`领先远端 ${br.ahead} 个提交（可 Push 推送）`}
                >
                  <ArrowUpFromLine size={11} />
                  {br.ahead}
                </span>
              )}
            </span>
          )}
        </div>
      );
    });
  };

  return (
    <div className="git-log-layout">
      {/* Left Pane: Branches Tree */}
      <div className="git-branches-pane" style={{ width: branchesWidth, borderRight: 'none' }}>
        <div style={{ padding: '5px 6px', borderBottom: '1px solid var(--border-light)' }}>
          <div style={{ position: 'relative' }}>
            <Search size={12} style={{ position: 'absolute', left: 7, top: 6, color: 'var(--text-muted)' }} />
            <input
              className="idea-input"
              style={{ paddingLeft: 23, height: 24 }}
              placeholder="Branch or tag"
              value={branchSearch}
              onChange={(e) => setBranchSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="tree-scroll">
          <div
            className={`tree-row ${selectedBranch === '__ALL__' ? 'selected' : ''}`}
            style={{ paddingLeft: 10 }}
            onClick={() => setSelectedBranch('__ALL__')}
          >
            <GitBranchIcon size={13} color="#3574f0" />
            <span className="tree-label">All Branches</span>
          </div>

          <div
            className={`tree-row ${selectedBranch === 'HEAD' ? 'selected-strong' : ''}`}
            style={{ paddingLeft: 10 }}
            onClick={() => setSelectedBranch('HEAD')}
          >
            <Star size={12} color="#f59e0b" />
            <span className="tree-label">HEAD (Current Branch)</span>
          </div>

          {/* Local */}
          <div
            className="tree-row"
            style={{ paddingLeft: 6, fontWeight: 600 }}
            onClick={() => toggleFolder('__LOCAL__')}
          >
            {expandedFolders.has('__LOCAL__') ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>Local</span>
          </div>
          {expandedFolders.has('__LOCAL__') && renderBranchNodes(localTree, 1)}

          {/* Remote */}
          <div
            className="tree-row"
            style={{ paddingLeft: 6, fontWeight: 600 }}
            onClick={() => toggleFolder('__REMOTE__')}
          >
            {expandedFolders.has('__REMOTE__') ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>Remote</span>
          </div>
          {expandedFolders.has('__REMOTE__') &&
            remoteGroups.map((rg) => {
              const rId = `__REMOTE_${rg.remoteName}`;
              const isOpen = branchSearch.trim().length > 0 || expandedFolders.has(rId);
              return (
                <React.Fragment key={rId}>
                  <div
                    className="tree-row"
                    style={{ paddingLeft: 18 }}
                    onClick={() => toggleFolder(rId)}
                  >
                    {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <Folder size={13} color="#64748b" />
                    <span>{rg.remoteName}</span>
                  </div>
                  {isOpen && renderBranchNodes(rg.tree, 2)}
                </React.Fragment>
              );
            })}
        </div>
      </div>

      <div
        className="resizer-v"
        onMouseDown={(e) => startHorizontalDrag(e, branchesWidth, setBranchesWidth, 160, 480, false)}
      />

      {/* Middle Pane: Filter Bar + Commit Graph & Table */}
      <div className="git-commits-pane" style={{ borderRight: 'none' }}>
        <div className="git-filter-bar">
          <div style={{ position: 'relative', width: 170, flexShrink: 0 }}>
            <Search size={12} style={{ position: 'absolute', left: 7, top: 6, color: 'var(--text-muted)' }} />
            <input
              className="idea-input"
              style={{ paddingLeft: 23, height: 23 }}
              placeholder="Text or hash"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
            />
          </div>

          {/* Branch Filter Pill */}
          <div
            className={`filter-pill ${selectedBranch === '__ALL__' ? 'inactive' : ''}`}
            onClick={() => {
              if (selectedBranch !== '__ALL__') setSelectedBranch('__ALL__');
              else if (currentBranch) setSelectedBranch(currentBranch);
            }}
            title="点击切换当前分支过滤"
          >
            <span>
              Branch:{' '}
              <b>
                {selectedBranch === '__ALL__'
                  ? 'All'
                  : selectedBranch === 'HEAD'
                  ? currentBranch || 'HEAD'
                  : selectedBranch}
              </b>
            </span>
            {selectedBranch !== '__ALL__' && <X size={11} />}
          </div>

          {/* User Filter Pill (me) */}
          <div
            className={`filter-pill ${!userFilter ? 'inactive' : ''}`}
            onClick={() => {
              if (userFilter) {
                setUserFilter('');
              } else if (currentUser.name) {
                setUserFilter(currentUser.name);
              } else {
                const input = window.prompt('输入作者名称过滤:', '');
                if (input) setUserFilter(input.trim());
              }
            }}
            title={currentUser.name ? `点击筛选自己 (${currentUser.name})` : '点击按作者筛选'}
          >
            <span>
              User:{' '}
              <b>
                {!userFilter ? 'All' : userFilter === currentUser.name ? 'me' : userFilter}
              </b>
            </span>
            {userFilter && <X size={11} />}
          </div>

          {/* Date Filter */}
          <select
            className="repo-select"
            style={{ height: 23, fontSize: 11.5, padding: '0 6px' }}
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            title="按日期范围过滤"
          >
            <option value="">Date: All</option>
            <option value="1 day ago">Today</option>
            <option value="7 days ago">Last 7 days</option>
            <option value="30 days ago">Last 30 days</option>
            <option value="90 days ago">Last 90 days</option>
          </select>

          {/* Paths Filter */}
          {showPathInput ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
              <input
                className="idea-input"
                style={{ width: 130, height: 23 }}
                placeholder="路径过滤 e.g. src/"
                value={pathFilter}
                onChange={(e) => setPathFilter(e.target.value)}
                autoFocus
              />
              <button
                className="tab-close-btn"
                onClick={() => {
                  setPathFilter('');
                  setShowPathInput(false);
                }}
              >
                <X size={12} />
              </button>
            </div>
          ) : (
            <div
              className={`filter-pill ${!pathFilter ? 'inactive' : ''}`}
              onClick={() => setShowPathInput(true)}
            >
              Paths{pathFilter ? `: ${pathFilter}` : ''}
            </div>
          )}

          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              className="toolbar-btn"
              style={{ height: 22, padding: '0 5px' }}
              onClick={() => {
                loadMeta();
                loadCommits(0, false);
              }}
              title="刷新提交记录"
            >
              <RefreshCw size={12} />
            </button>
          </div>
        </div>

        <div
          ref={listScrollRef}
          className="commit-list-scroll"
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        >
          {loadingLog && commits.length === 0 ? (
            <div className="empty-state" style={{ fontSize: 12 }}>
              加载提交历史...
            </div>
          ) : graphRows.length === 0 ? (
            <div className="empty-state" style={{ fontSize: 12 }}>
              当前过滤条件下没有提交记录
            </div>
          ) : (
            <>
              {topSpacer > 0 && <div style={{ height: topSpacer }} />}
              {visibleGraphRows.map((row) => {
                const c = row.commit;
                const isSel = selectedCommit?.hash === c.hash;
                return (
                  <div
                    key={c.hash}
                    className={`commit-row ${isSel ? 'selected' : ''}`}
                    onClick={() => setSelectedCommit(c)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setSelectedCommit(c);
                      const menuW = 240;
                      const menuH = 290;
                      const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
                      const y = Math.min(e.clientY, window.innerHeight - menuH - 8);
                      setCommitCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), commit: c });
                    }}
                  >
                    <CommitGraphSvg row={row} totalLanes={maxGraphLanes} />
                    <div className="commit-subject" title={c.subject}>
                      {c.refs.slice(0, 3).map((ref) => {
                        const isHead = ref.includes('HEAD');
                        const isTag = ref.startsWith('tag:');
                        const isRem = ref.includes('origin/') || ref.includes('upstream/');
                        const cls = isHead ? 'head' : isTag ? 'tag' : isRem ? 'remote' : '';
                        return (
                          <span key={ref} className={`commit-ref-tag ${cls}`}>
                            {ref.replace('HEAD -> ', '')}
                          </span>
                        );
                      })}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.subject}</span>
                    </div>
                    <div className="commit-author" title={c.authorEmail}>
                      {c.authorName}
                    </div>
                    <div className="commit-date">{formatIdeaDate(c.authorTimestamp)}</div>
                  </div>
                );
              })}
              {bottomSpacer > 0 && <div style={{ height: bottomSpacer }} />}

              {hasMore && (
                <div style={{ padding: 10, textAlign: 'center' }}>
                  <button
                    className="toolbar-btn outlined"
                    disabled={loadingLog}
                    onClick={() => loadCommits(commits.length, true)}
                  >
                    {loadingLog ? '加载中...' : `加载更多提交记录（已加载 ${commits.length} 条）`}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <div
        className="resizer-v"
        onMouseDown={(e) => startHorizontalDrag(e, detailsWidth, setDetailsWidth, 210, 620, true)}
      />

      {/* Right Pane: Top = Changed Files, Bottom = Commit Details */}
      <div className="git-details-pane" style={{ width: detailsWidth }}>
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div className="pane-header" style={{ height: 28, fontSize: 11.5 }}>
            <span>Changed Files {commitFiles.length > 0 ? `(${commitFiles.length})` : ''}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: 11 }}>
                点击查看 Diff
              </span>
              <button
                className={`toolbar-btn ${filesTreeMode ? 'active' : ''}`}
                style={{ height: 20, padding: '0 4px' }}
                title={filesTreeMode ? '切换为平铺列表' : '切换为目录树视图'}
                onClick={() => setFilesTreeMode((m) => !m)}
              >
                {filesTreeMode ? <FolderTree size={12} /> : <List size={12} />}
              </button>
            </div>
          </div>

          <div className="tree-scroll">
            {!selectedCommit ? (
              <div className="empty-state" style={{ fontSize: 12 }}>
                Select commit to view changes
              </div>
            ) : loadingFiles ? (
              <div className="empty-state" style={{ fontSize: 12 }}>
                加载改动文件...
              </div>
            ) : commitFiles.length === 0 ? (
              <div className="empty-state" style={{ fontSize: 12 }}>
                此提交无文件改动
              </div>
            ) : filesTreeMode ? (
              (() => {
                const renderCommitTree = (nodes: FileTreeNode[], depth: number): React.ReactNode =>
                  nodes.map((node) => {
                    if (!node.isFolder && node.file) {
                      const f = node.file;
                      return (
                        <div
                          key={f.path}
                          className={`tree-row ${selectedFilePath === f.path ? 'selected' : ''}`}
                          style={{ paddingLeft: 10 + depth * 14 }}
                          onClick={() => handleOpenCommitFileDiff(f)}
                          title={f.path}
                        >
                          <span
                            className={`git-status-${f.status}`}
                            style={{ width: 14, fontWeight: 700, fontSize: 11, flexShrink: 0 }}
                          >
                            {f.status}
                          </span>
                          <FileCode2 size={13} color="#64748b" style={{ flexShrink: 0 }} />
                          <span className={`tree-label git-status-${f.status}`}>{getFileName(f.path)}</span>
                        </div>
                      );
                    }
                    const isCol = collapsedCommitDirs.has(node.id);
                    return (
                      <React.Fragment key={node.id}>
                        <div
                          className="tree-row"
                          style={{ paddingLeft: 6 + depth * 14 }}
                          onClick={() =>
                            setCollapsedCommitDirs((prev) => {
                              const next = new Set(prev);
                              if (next.has(node.id)) next.delete(node.id);
                              else next.add(node.id);
                              return next;
                            })
                          }
                          title={node.label}
                        >
                          {isCol ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                          {isCol ? (
                            <Folder size={13} color="#ca8a04" style={{ flexShrink: 0 }} />
                          ) : (
                            <FolderOpen size={13} color="#eab308" style={{ flexShrink: 0 }} />
                          )}
                          <span className="tree-label" style={{ fontWeight: 500 }}>
                            {node.label}
                          </span>
                          <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 4 }}>
                            {node.filePaths.length}
                          </span>
                        </div>
                        {!isCol && renderCommitTree(node.children, depth + 1)}
                      </React.Fragment>
                    );
                  });
                return renderCommitTree(commitFilesTree, 0);
              })()
            ) : (
              commitFiles.map((f) => (
                <div
                  key={f.path}
                  className={`tree-row ${selectedFilePath === f.path ? 'selected' : ''}`}
                  style={{ paddingLeft: 10 }}
                  onClick={() => handleOpenCommitFileDiff(f)}
                  title={f.path}
                >
                  <span
                    className={`git-status-${f.status}`}
                    style={{ width: 14, fontWeight: 700, fontSize: 11, flexShrink: 0 }}
                  >
                    {f.status}
                  </span>
                  <FileCode2 size={13} color="#64748b" style={{ flexShrink: 0 }} />
                  <span className={`tree-label git-status-${f.status}`}>{getFileName(f.path)}</span>
                  {getDirName(f.path) && (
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
              ))
            )}
          </div>
        </div>

        <div className="resizer-h" onMouseDown={startDetailsHeightDrag} />

        {/* Commit details */}
        <div
          style={{
            height: commitDetailsHeight,
            minHeight: 85,
            flexShrink: 0,
            overflow: 'auto',
            padding: '8px 10px',
            background: 'var(--bg-subtle)',
            userSelect: 'text',
          }}
        >
          {!selectedCommit ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 12, textAlign: 'center', marginTop: 32 }}>
              Commit details
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
              <div style={{ fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1.4 }}>
                {selectedCommit.subject}
              </div>
              {selectedCommit.body && (
                <pre
                  style={{
                    fontFamily: 'var(--font-ui)',
                    whiteSpace: 'pre-wrap',
                    fontSize: 11.5,
                    color: 'var(--text-secondary)',
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-light)',
                    borderRadius: 4,
                    padding: 6,
                  }}
                >
                  {selectedCommit.body}
                </pre>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)', fontSize: 11.5 }}>
                <span style={{ fontFamily: 'var(--font-mono)' }}>{selectedCommit.shortHash}</span>
                <button
                  className="toolbar-btn"
                  style={{ height: 19, padding: '0 4px' }}
                  title="复制完整 Hash"
                  onClick={() => {
                    navigator.clipboard.writeText(selectedCommit.hash);
                    onNotify(`已复制 Commit Hash: ${selectedCommit.shortHash}`, 'info');
                  }}
                >
                  <Copy size={11} />
                </button>
                <span>·</span>
                <span>{selectedCommit.authorName}</span>
                <span>&lt;{selectedCommit.authorEmail}&gt;</span>
              </div>
              <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                {selectedCommit.authorDate}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Commit Row Context Menu */}
      {commitCtxMenu && (
        <div
          className="context-menu"
          style={{ left: commitCtxMenu.x, top: commitCtxMenu.y, minWidth: 230 }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="context-menu-item"
            onClick={() => handleCommitAction('copy-hash', commitCtxMenu.commit)}
          >
            <Copy size={13} />
            Copy Revision Number ({commitCtxMenu.commit.shortHash})
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleCommitAction('copy-msg', commitCtxMenu.commit)}
          >
            <Copy size={13} />
            Copy Commit Message
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item"
            onClick={() => handleCommitAction('cherry-pick', commitCtxMenu.commit)}
          >
            <GitCommitHorizontal size={13} color="#067d17" />
            Cherry-Pick
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleCommitAction('revert', commitCtxMenu.commit)}
          >
            <RotateCcw size={13} />
            Revert Commit
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleCommitAction('new-branch', commitCtxMenu.commit)}
          >
            <GitBranchIcon size={13} />
            New Branch from Commit...
          </button>

          <div className="context-menu-sep" />

          <button
            className="context-menu-item"
            onClick={() => handleCommitAction('reset-soft', commitCtxMenu.commit)}
          >
            <RotateCcw size={13} color="#2563eb" />
            Reset Current Branch (Soft)
          </button>
          <button
            className="context-menu-item"
            onClick={() => handleCommitAction('reset-mixed', commitCtxMenu.commit)}
          >
            <RotateCcw size={13} color="#d97706" />
            Reset Current Branch (Mixed)
          </button>
          <button
            className="context-menu-item danger"
            onClick={() => handleCommitAction('reset-hard', commitCtxMenu.commit)}
          >
            <Trash2 size={13} />
            Reset Current Branch (Hard)...
          </button>
        </div>
      )}

      {/* Branch Context Menu */}
      {ctxMenu && (
        <div
          className="context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y, minWidth: 205 }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="context-menu-item"
            onClick={() => handleBranchAction('update', ctxMenu.branch)}
          >
            <ArrowDownToLine size={13} color="#2563eb" />
            {ctxMenu.branch.isRemote ? 'Pull into Current' : 'Update (Pull)'}
          </button>
          {!ctxMenu.branch.isRemote && (
            <>
              <button
                className="context-menu-item"
                onClick={() => handleBranchAction('push', ctxMenu.branch)}
              >
                <ArrowUpFromLine size={13} color="#067d17" />
                Push...
              </button>
              <button
                className="context-menu-item"
                onClick={() => handleBranchAction('create-mr', ctxMenu.branch)}
              >
                <ExternalLink size={13} color="#3574f0" />
                创建合并请求 (Create MR)
              </button>
            </>
          )}
          <button
            className="context-menu-item"
            onClick={() => handleBranchAction('fetch', ctxMenu.branch)}
          >
            <RefreshCw size={13} />
            Fetch
          </button>

          <div className="context-menu-sep" />

          {!ctxMenu.branch.isCurrent && (
            <button
              className="context-menu-item"
              onClick={() => handleBranchAction('checkout', ctxMenu.branch)}
            >
              <GitBranchIcon size={13} />
              {ctxMenu.branch.isRemote ? `Checkout '${ctxMenu.branch.name}'` : 'Checkout'}
            </button>
          )}
          <button
            className="context-menu-item"
            onClick={() => handleBranchAction('new-branch', ctxMenu.branch)}
          >
            <GitBranchIcon size={13} />
            New Branch from Here...
          </button>
          {!ctxMenu.branch.isCurrent && (
            <button
              className="context-menu-item"
              onClick={() => handleBranchAction('merge', ctxMenu.branch)}
            >
              <GitMerge size={13} />
              Merge into Current
            </button>
          )}
          <div className="context-menu-sep" />
          <button
            className="context-menu-item"
            onClick={() => handleBranchAction('filter', ctxMenu.branch)}
          >
            <Search size={13} />
            Filter Log by Branch
          </button>
          {!ctxMenu.branch.isRemote && !ctxMenu.branch.isCurrent && (
            <>
              <div className="context-menu-sep" />
              <button
                className="context-menu-item danger"
                onClick={() => handleBranchAction('delete', ctxMenu.branch)}
              >
                <Trash2 size={13} />
                Delete Branch
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
