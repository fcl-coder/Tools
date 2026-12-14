import React, { useCallback, useEffect, useState } from 'react';
import { Archive, FileCode2, Play, RefreshCw, Trash2 } from 'lucide-react';
import type { GitChangedFile, GitStash } from '../../types/ipc';
import { DiffViewer } from '../DiffViewer';
import { getFileName } from '../../utils/format';

interface GitShelfViewProps {
  repoPath: string;
  refreshToken: number;
  onRepoMutated: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onStashCount?: (count: number) => void;
}

export const GitShelfView: React.FC<GitShelfViewProps> = ({
  repoPath,
  refreshToken,
  onRepoMutated,
  onNotify,
  onStashCount,
}) => {
  const [stashes, setStashes] = useState<GitStash[]>([]);
  const [selectedStash, setSelectedStash] = useState<GitStash | null>(null);
  const [files, setFiles] = useState<GitChangedFile[]>([]);
  const [selectedFile, setSelectedFile] = useState<GitChangedFile | null>(null);
  const [diffText, setDiffText] = useState('');
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [stashListWidth, setStashListWidth] = useState(260);
  const [filesWidth, setFilesWidth] = useState(250);

  const startResize = (
    e: React.MouseEvent,
    current: number,
    setter: (v: number) => void,
    min: number,
    max: number
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    const onMove = (ev: MouseEvent) => {
      setter(Math.max(min, Math.min(max, current + (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const loadStashes = useCallback(async () => {
    if (!repoPath) return;
    const list = await window.api.gitGetStashes(repoPath);
    setStashes(list);
    onStashCount?.(list.length);
    if (list.length > 0) {
      setSelectedStash((prev) => (prev && list.some((s) => s.ref === prev.ref) ? prev : list[0]));
    } else {
      setSelectedStash(null);
      setFiles([]);
      setDiffText('');
    }
  }, [repoPath, onStashCount]);

  useEffect(() => {
    loadStashes();
  }, [loadStashes, refreshToken]);

  useEffect(() => {
    if (!selectedStash || !repoPath) {
      setFiles([]);
      return;
    }
    window.api.gitStashFiles(repoPath, selectedStash.ref).then((f) => {
      setFiles(f);
      setSelectedFile(f[0] || null);
    });
  }, [repoPath, selectedStash]);

  useEffect(() => {
    if (!selectedStash || !selectedFile || !repoPath) {
      setDiffText('');
      return;
    }
    setLoadingDiff(true);
    window.api
      .gitStashDiff(repoPath, selectedStash.ref, selectedFile.path)
      .then(setDiffText)
      .finally(() => setLoadingDiff(false));
  }, [repoPath, selectedStash, selectedFile]);

  const handleApply = async (pop: boolean) => {
    if (!selectedStash) return;
    const res = await window.api.gitStashApply(repoPath, selectedStash.ref, pop);
    if (res.ok) {
      onNotify(pop ? '已恢复并移除该 Shelf' : '已应用该 Shelf 到工作区', 'success');
      onRepoMutated();
    } else {
      onNotify(`操作失败: ${res.error}`, 'error');
    }
  };

  const handleDrop = async () => {
    if (!selectedStash) return;
    if (!window.confirm(`确定删除 ${selectedStash.ref} (${selectedStash.message}) 吗？`)) return;
    const res = await window.api.gitStashDrop(repoPath, selectedStash.ref);
    if (res.ok) {
      onNotify('已删除该 Shelf', 'success');
      onRepoMutated();
    } else {
      onNotify(`删除失败: ${res.error}`, 'error');
    }
  };

  return (
    <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden' }}>
      {/* Stash list */}
      <div
        style={{
          width: stashListWidth,
          minWidth: 160,
          flexShrink: 0,
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-surface)',
        }}
      >
        <div className="pane-header" style={{ height: 28 }}>
          <span>Shelf / Stash ({stashes.length})</span>
          <button
            className="toolbar-btn"
            style={{ height: 22, padding: '0 5px' }}
            onClick={loadStashes}
            title="刷新 Shelf"
          >
            <RefreshCw size={12} />
          </button>
        </div>

        <div className="tree-scroll">
          {stashes.length === 0 ? (
            <div className="empty-state" style={{ fontSize: 12 }}>
              暂无 Shelf / Stash 记录
            </div>
          ) : (
            stashes.map((s) => (
              <div
                key={s.ref}
                className={`tree-row ${selectedStash?.ref === s.ref ? 'selected-strong' : ''}`}
                style={{ paddingLeft: 10, height: 28 }}
                onClick={() => setSelectedStash(s)}
                title={s.message}
              >
                <Archive size={13} style={{ flexShrink: 0 }} />
                <span className="tree-label">{s.message || s.ref}</span>
              </div>
            ))
          )}
        </div>
      </div>

      <div
        className="resizer-v"
        onMouseDown={(e) => startResize(e, stashListWidth, setStashListWidth, 160, 560)}
      />

      {/* Stash files */}
      <div
        style={{
          width: filesWidth,
          minWidth: 160,
          flexShrink: 0,
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-surface)',
        }}
      >
        <div className="pane-header" style={{ height: 28 }}>
          <span>Files ({files.length})</span>
          {selectedStash && (
            <div style={{ display: 'flex', gap: 3 }}>
              <button
                className="toolbar-btn"
                style={{ height: 21, padding: '0 5px', fontSize: 11 }}
                title="Unshelve (Apply)"
                onClick={() => handleApply(false)}
              >
                <Play size={11} /> Apply
              </button>
              <button
                className="toolbar-btn"
                style={{ height: 21, padding: '0 5px', fontSize: 11 }}
                title="Unshelve & Drop (Pop)"
                onClick={() => handleApply(true)}
              >
                Pop
              </button>
              <button
                className="toolbar-btn"
                style={{ height: 21, padding: '0 4px' }}
                title="删除"
                onClick={handleDrop}
              >
                <Trash2 size={11} color="#d93025" />
              </button>
            </div>
          )}
        </div>

        <div className="tree-scroll">
          {files.map((f) => (
            <div
              key={f.path}
              className={`tree-row ${selectedFile?.path === f.path ? 'selected' : ''}`}
              style={{ paddingLeft: 10 }}
              onClick={() => setSelectedFile(f)}
              title={f.path}
            >
              <span className={`git-status-${f.status}`} style={{ width: 14, fontWeight: 700, fontSize: 11 }}>
                {f.status}
              </span>
              <FileCode2 size={13} color="#64748b" />
              <span className="tree-label">{getFileName(f.path)}</span>
            </div>
          ))}
        </div>
      </div>

      <div
        className="resizer-v"
        onMouseDown={(e) => startResize(e, filesWidth, setFilesWidth, 160, 560)}
      />

      {/* Stash Diff */}
      <DiffViewer
        title={selectedFile ? `${selectedFile.path} (${selectedStash?.ref})` : 'Shelf Diff'}
        diffText={diffText}
        loading={loadingDiff}
      />
    </div>
  );
};
