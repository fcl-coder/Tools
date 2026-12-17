import React, { useEffect, useState } from 'react';
import { Maximize2, Minimize2, RefreshCw, Terminal as TerminalIcon } from 'lucide-react';
import { GitLogView } from './GitLogView';
import { GitLocalChangesView } from './GitLocalChangesView';
import { GitShelfView } from './GitShelfView';
import { GitConsoleView } from './GitConsoleView';
import { TerminalView } from './TerminalView';

export type GitTabId = 'local' | 'shelf' | 'log' | 'console' | 'terminal';

interface GitToolWindowProps {
  repoPath: string | null;
  rootPath: string | null;
  repoName?: string;
  initialChangeCount?: number;
  externalPathFilter?: { path: string; nonce: number } | null;
  terminalFocusNonce: number;
  activeTab: GitTabId;
  onChangeTab: (tab: GitTabId) => void;
  refreshToken: number;
  maximized: boolean;
  onToggleMaximize: () => void;
  onRefresh: () => void;
  onOpenDiff: (title: string, diffText: string, fullFilePath?: string) => void;
  onJumpToSource: (fullPath: string) => void;
  onPreviewSource?: (fullPath: string) => void;
  onDiffFileSaved?: (fullPath: string) => void;
  onShowFileHistory: (fullPath: string) => void;
  onRepoMutated: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error', action?: { label: string; onClick: () => void }) => void;
}

export const GitToolWindow: React.FC<GitToolWindowProps> = ({
  repoPath,
  rootPath,
  repoName,
  initialChangeCount = 0,
  externalPathFilter,
  terminalFocusNonce,
  activeTab,
  onChangeTab,
  refreshToken,
  maximized,
  onToggleMaximize,
  onRefresh,
  onOpenDiff,
  onJumpToSource,
  onPreviewSource,
  onDiffFileSaved,
  onShowFileHistory,
  onRepoMutated,
  onNotify,
}) => {
  const [logTitle, setLogTitle] = useState('Log');
  const [changeCount, setChangeCount] = useState(initialChangeCount);
  const [stashCount, setStashCount] = useState(0);

  // Keep changeCount & stashCount badges always accurate when switching repos or refreshing
  useEffect(() => {
    setChangeCount(initialChangeCount);
  }, [initialChangeCount, repoPath]);

  useEffect(() => {
    if (!repoPath) {
      setStashCount(0);
      return;
    }
    let cancelled = false;
    window.api.gitGetStashes(repoPath).then((list) => {
      if (!cancelled) setStashCount(list.length);
    });
    return () => {
      cancelled = true;
    };
  }, [repoPath, refreshToken]);

  return (
    <div className="git-tool-window" style={{ height: '100%' }}>
      <div className="git-header-bar">
        <div className="git-tabs">
          <span className="git-title-label">
            Git{repoName ? ` · ${repoName}` : ''}
          </span>

          <button
            className={`git-tab ${activeTab === 'local' ? 'active' : ''}`}
            onClick={() => onChangeTab('local')}
          >
            Local Changes
            {changeCount > 0 && <span className="git-tab-badge">{changeCount}</span>}
          </button>

          <button
            className={`git-tab ${activeTab === 'shelf' ? 'active' : ''}`}
            onClick={() => onChangeTab('shelf')}
          >
            Shelf
            {stashCount > 0 && <span className="git-tab-badge">{stashCount}</span>}
          </button>

          <button
            className={`git-tab ${activeTab === 'log' ? 'active' : ''}`}
            onClick={() => onChangeTab('log')}
          >
            {logTitle}
          </button>

          <button
            className={`git-tab ${activeTab === 'console' ? 'active' : ''}`}
            onClick={() => onChangeTab('console')}
          >
            Console
          </button>

          <button
            className={`git-tab ${activeTab === 'terminal' ? 'active' : ''}`}
            onClick={() => onChangeTab('terminal')}
            title="内置终端 (Ctrl+J 快速呼出/切换)"
          >
            <TerminalIcon size={12} />
            Terminal
            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Ctrl+J</span>
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            className="toolbar-btn"
            style={{ height: 22, padding: '0 5px' }}
            onClick={onRefresh}
            title="刷新当前 Git 仓库"
          >
            <RefreshCw size={12} />
          </button>
          <button
            className="toolbar-btn"
            style={{ height: 22, padding: '0 5px' }}
            onClick={onToggleMaximize}
            title={maximized ? '恢复窗口大小' : '最大化 Git 面板'}
          >
            {maximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
        </div>
      </div>

      {/* Keep Terminal mounted even when switching to Git tabs so dev servers stay running! */}
      <TerminalView
        visible={activeTab === 'terminal'}
        defaultCwd={repoPath || rootPath}
        focusNonce={terminalFocusNonce}
      />

      {activeTab !== 'terminal' && (!repoPath ? (
        <div className="empty-state" style={{ fontSize: 12.5 }}>
          <div>未检测到 Git 仓库</div>
          <div style={{ color: 'var(--text-muted)' }}>
            打开包含 Git 项目的文件夹后，系统会自动扫描并列出所有子仓库
          </div>
        </div>
      ) : (
        <>
          {activeTab === 'log' && (
            <GitLogView
              repoPath={repoPath}
              refreshToken={refreshToken}
              externalPathFilter={externalPathFilter}
              onOpenDiff={onOpenDiff}
              onRepoMutated={onRepoMutated}
              onNotify={onNotify}
              onLogTitleChange={setLogTitle}
            />
          )}
          {activeTab === 'local' && (
            <GitLocalChangesView
              repoPath={repoPath}
              refreshToken={refreshToken}
              onOpenDiff={onOpenDiff}
              onJumpToSource={onJumpToSource}
              onPreviewSource={onPreviewSource}
              onDiffFileSaved={onDiffFileSaved}
              onShowFileHistory={onShowFileHistory}
              onRepoMutated={onRepoMutated}
              onNotify={onNotify}
              onChangeCount={setChangeCount}
            />
          )}
          {activeTab === 'shelf' && (
            <GitShelfView
              repoPath={repoPath}
              refreshToken={refreshToken}
              onRepoMutated={onRepoMutated}
              onNotify={onNotify}
              onStashCount={setStashCount}
            />
          )}
          {activeTab === 'console' && <GitConsoleView />}
        </>
      ))}
    </div>
  );
};
