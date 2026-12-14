import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Layers,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import type { RepoInfo } from '../../types/ipc';
import { formatIdeaDate } from '../../utils/format';

interface MultiRepoDashboardProps {
  open: boolean;
  repos: RepoInfo[];
  onClose: () => void;
  onSelectRepo: (repoPath: string, targetTab?: 'log' | 'local') => void;
  onRefreshAll: () => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

interface RepoOpStatus {
  state: 'running' | 'ok' | 'error';
  message: string;
}

export const MultiRepoDashboard: React.FC<MultiRepoDashboardProps> = ({
  open,
  repos,
  onClose,
  onSelectRepo,
  onRefreshAll,
  onNotify,
}) => {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(repos.map((r) => r.path)));
  const [opMap, setOpMap] = useState<Record<string, RepoOpStatus>>({});
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const validSelected = repos.filter((r) => selected.has(r.path));
  const allSelected = repos.length > 0 && validSelected.length === repos.length;

  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(repos.map((r) => r.path)));
  };

  const toggleOne = (p: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  };

  const runBatch = async (kind: 'fetch' | 'pull' | 'push' | 'checkout') => {
    const targets = validSelected.length > 0 ? validSelected : repos;
    if (targets.length === 0) return;

    let branchTarget = '';
    if (kind === 'checkout') {
      const input = window.prompt(`输入要批量切换的目标分支名（作用于选中的 ${targets.length} 个仓库）:`, 'master');
      if (!input || !input.trim()) return;
      branchTarget = input.trim();
    }

    setBusy(true);
    const initialStatus: Record<string, RepoOpStatus> = {};
    for (const r of targets) {
      initialStatus[r.path] = { state: 'running', message: `正在执行 ${kind}...` };
    }
    setOpMap(initialStatus);

    let okCount = 0;
    let failCount = 0;

    await Promise.all(
      targets.map(async (r) => {
        try {
          const res =
            kind === 'fetch'
              ? await window.api.gitFetch(r.path)
              : kind === 'pull'
              ? await window.api.gitPull(r.path)
              : kind === 'push'
              ? await window.api.gitPush(r.path)
              : await window.api.gitCheckout(r.path, branchTarget);

          if (res.ok) {
            okCount++;
            setOpMap((prev) => ({
              ...prev,
              [r.path]: { state: 'ok', message: `${kind.toUpperCase()} 成功` },
            }));
          } else {
            failCount++;
            setOpMap((prev) => ({
              ...prev,
              [r.path]: { state: 'error', message: (res.error || '失败').slice(0, 90) },
            }));
          }
        } catch (err: any) {
          failCount++;
          setOpMap((prev) => ({
            ...prev,
            [r.path]: { state: 'error', message: String(err?.message || err).slice(0, 90) },
          }));
        }
      })
    );

    setBusy(false);
    await onRefreshAll();
    onNotify(
      `批量 ${kind.toUpperCase()} 完成：成功 ${okCount} 个${failCount > 0 ? `，失败 ${failCount} 个` : ''}`,
      failCount > 0 ? 'error' : 'success'
    );
  };

  const totalDirty = repos.filter((r) => r.changeCount > 0).length;
  const totalAhead = repos.reduce((acc, r) => acc + r.ahead, 0);
  const totalBehind = repos.reduce((acc, r) => acc + r.behind, 0);
  const totalConflicts = repos.reduce((acc, r) => acc + r.conflictCount, 0);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9990,
        background: 'rgba(15, 23, 42, 0.35)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: 'min(1120px, 94vw)',
          height: 'min(680px, 84vh)',
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-color)',
          borderRadius: 8,
          boxShadow: '0 20px 60px rgba(0,0,0,0.28)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            height: 40,
            padding: '0 14px',
            background: 'var(--bg-toolbar)',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Layers size={15} color="#3574f0" />
            <span style={{ fontWeight: 700, fontSize: 13 }}>多仓库总控台（Multi-Repo Dashboard）</span>
            <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
              共 {repos.length} 仓 · {totalDirty} 仓有改动 · ↓{totalBehind} 待拉取 · ↑{totalAhead} 待推送
              {totalConflicts > 0 ? ` · ⚠️ ${totalConflicts} 冲突` : ''}
            </span>
          </div>
          <button className="tab-close-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {/* Batch Action Bar */}
        <div
          style={{
            padding: '8px 14px',
            background: 'var(--bg-subtle)',
            borderBottom: '1px solid var(--border-light)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12 }}>
              <input type="checkbox" checked={allSelected} onChange={toggleAll} />
              全选（已选 {validSelected.length}/{repos.length}）
            </label>
            <div className="toolbar-divider" />
            <button
              className="toolbar-btn outlined"
              disabled={busy || validSelected.length === 0}
              onClick={() => runBatch('fetch')}
            >
              <RefreshCw size={12} /> 批量 Fetch
            </button>
            <button
              className="toolbar-btn outlined"
              disabled={busy || validSelected.length === 0}
              onClick={() => runBatch('pull')}
            >
              <ArrowDownToLine size={12} color="#2563eb" /> 批量 Pull
            </button>
            <button
              className="toolbar-btn outlined"
              disabled={busy || validSelected.length === 0}
              onClick={() => runBatch('push')}
            >
              <ArrowUpFromLine size={12} color="#067d17" /> 批量 Push
            </button>
            <button
              className="toolbar-btn outlined"
              disabled={busy || validSelected.length === 0}
              onClick={() => runBatch('checkout')}
            >
              <GitBranch size={12} /> 批量切换分支...
            </button>
          </div>

          <button className="toolbar-btn" disabled={busy} onClick={() => onRefreshAll()}>
            <RefreshCw size={12} /> 刷新状态
          </button>
        </div>

        {/* Table */}
        <div style={{ flex: 1, overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead>
              <tr
                style={{
                  position: 'sticky',
                  top: 0,
                  background: 'var(--bg-toolbar)',
                  borderBottom: '1px solid var(--border-color)',
                  textAlign: 'left',
                  color: 'var(--text-secondary)',
                  fontSize: 11.5,
                }}
              >
                <th style={{ padding: '7px 10px', width: 34 }} />
                <th style={{ padding: '7px 8px', width: 170 }}>仓库</th>
                <th style={{ padding: '7px 8px', width: 130 }}>当前分支</th>
                <th style={{ padding: '7px 8px', width: 125 }}>同步状态</th>
                <th style={{ padding: '7px 8px', width: 95 }}>工作区改动</th>
                <th style={{ padding: '7px 8px' }}>最新提交 / 批量执行状态</th>
                <th style={{ padding: '7px 10px', width: 140, textAlign: 'right' }}>快捷操作</th>
              </tr>
            </thead>
            <tbody>
              {repos.map((r) => {
                const isChecked = selected.has(r.path);
                const op = opMap[r.path];
                return (
                  <tr
                    key={r.path}
                    style={{
                      borderBottom: '1px solid var(--border-light)',
                      background: isChecked ? 'transparent' : undefined,
                    }}
                  >
                    <td style={{ padding: '7px 10px' }}>
                      <input type="checkbox" checked={isChecked} onChange={() => toggleOne(r.path)} />
                    </td>
                    <td style={{ padding: '7px 8px', fontWeight: 600 }}>
                      <span
                        style={{ cursor: 'pointer', color: 'var(--accent)' }}
                        onClick={() => {
                          onSelectRepo(r.path, 'log');
                          onClose();
                        }}
                        title={r.path}
                      >
                        {r.name}
                      </span>
                    </td>
                    <td style={{ padding: '7px 8px' }}>
                      <span className="repo-badge">
                        <GitBranch size={10} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                        {r.currentBranch}
                      </span>
                    </td>
                    <td style={{ padding: '7px 8px', fontSize: 12 }}>
                      {r.behind === 0 && r.ahead === 0 ? (
                        <span style={{ color: 'var(--text-muted)' }}>已同步</span>
                      ) : (
                        <span style={{ display: 'inline-flex', gap: 8, fontWeight: 600 }}>
                          {r.behind > 0 && (
                            <span style={{ color: '#2563eb' }} title="待拉取提交">
                              ↓{r.behind}
                            </span>
                          )}
                          {r.ahead > 0 && (
                            <span style={{ color: '#067d17' }} title="待推送提交">
                              ↑{r.ahead}
                            </span>
                          )}
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '7px 8px' }}>
                      {r.conflictCount > 0 ? (
                        <span
                          style={{
                            color: 'var(--status-conflict)',
                            fontWeight: 600,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            cursor: 'pointer',
                          }}
                          onClick={() => {
                            onSelectRepo(r.path, 'local');
                            onClose();
                          }}
                        >
                          <AlertTriangle size={12} /> {r.conflictCount} 冲突
                        </span>
                      ) : r.changeCount > 0 ? (
                        <span
                          className="repo-badge dirty"
                          style={{ cursor: 'pointer' }}
                          onClick={() => {
                            onSelectRepo(r.path, 'local');
                            onClose();
                          }}
                        >
                          *{r.changeCount} 文件
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>干净</span>
                      )}
                    </td>
                    <td style={{ padding: '7px 8px', maxWidth: 340 }}>
                      {op ? (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5,
                            color:
                              op.state === 'ok'
                                ? 'var(--status-added)'
                                : op.state === 'error'
                                ? 'var(--status-conflict)'
                                : 'var(--accent)',
                            fontSize: 12,
                          }}
                        >
                          {op.state === 'ok' && <CheckCircle2 size={13} />}
                          {op.state === 'error' && <XCircle size={13} />}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {op.message}
                          </span>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              color: 'var(--text-secondary)',
                              flex: 1,
                            }}
                            title={r.lastCommitSubject}
                          >
                            {r.lastCommitSubject || '-'}
                          </span>
                          {r.lastCommitTimestamp && (
                            <span style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
                              {formatIdeaDate(r.lastCommitTimestamp)}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '7px 10px', textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        <button
                          className="toolbar-btn outlined"
                          style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                          onClick={() => {
                            onSelectRepo(r.path, r.changeCount > 0 ? 'local' : 'log');
                            onClose();
                          }}
                        >
                          查看
                        </button>
                        <button
                          className="toolbar-btn outlined"
                          style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                          title="在浏览器打开创建 MR / PR"
                          onClick={async () => {
                            const url = await window.api.gitGetCreateMrUrl(r.path, r.currentBranch);
                            if (url) window.api.openExternalUrl(url);
                            else onNotify('未找到 origin 远端地址', 'error');
                          }}
                        >
                          <ExternalLink size={11} /> MR
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
