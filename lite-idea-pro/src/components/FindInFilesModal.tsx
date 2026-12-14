import React, { useEffect, useRef, useState } from 'react';
import { FileCode2, Search, X } from 'lucide-react';
import type { ContentSearchMatch } from '../types/ipc';

interface FindInFilesModalProps {
  open: boolean;
  rootPath: string | null;
  activeRepoPath: string | null;
  activeRepoName?: string;
  onClose: () => void;
  onJumpToMatch: (filePath: string, line: number) => void;
}

const FILE_MASK_PRESETS = [
  { label: '全部', value: '' },
  { label: 'Java', value: '*.java' },
  { label: 'XML', value: '*.xml' },
  { label: 'Java+XML', value: '*.java, *.xml' },
  { label: 'Vue/TS/JS', value: '*.vue, *.ts, *.tsx, *.js' },
  { label: 'Python', value: '*.py' },
  { label: 'SQL', value: '*.sql' },
  { label: 'MD', value: '*.md' },
];

export const FindInFilesModal: React.FC<FindInFilesModalProps> = ({
  open,
  rootPath,
  activeRepoPath,
  activeRepoName,
  onClose,
  onJumpToMatch,
}) => {
  const [query, setQuery] = useState('');
  const [fileMask, setFileMask] = useState('');
  const [scope, setScope] = useState<'repo' | 'workspace'>(activeRepoPath ? 'repo' : 'workspace');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matches, setMatches] = useState<ContentSearchMatch[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      if (!activeRepoPath && scope === 'repo') setScope('workspace');
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open, activeRepoPath, scope]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const searchRoot = scope === 'repo' && activeRepoPath ? activeRepoPath : rootPath;
    if (!searchRoot || query.trim().length < 2) {
      setMatches([]);
      setTruncated(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await window.api.searchInFiles(searchRoot, query, {
          caseSensitive,
          maxResults: 200,
          fileMask: fileMask.trim() || undefined,
        });
        if (!cancelled) {
          setMatches(res.matches);
          setTruncated(res.truncated);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, fileMask, scope, caseSensitive, activeRepoPath, rootPath]);

  if (!open) return null;

  const highlightMatch = (text: string) => {
    const q = query.trim();
    if (!q) return text;
    const idx = caseSensitive ? text.indexOf(q) : text.toLowerCase().indexOf(q.toLowerCase());
    if (idx === -1) return text;
    return (
      <>
        {text.slice(0, idx)}
        <mark style={{ background: '#fde047', color: '#111827', borderRadius: 2, padding: '0 1px' }}>
          {text.slice(idx, idx + q.length)}
        </mark>
        {text.slice(idx + q.length)}
      </>
    );
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9990,
        background: 'rgba(15, 23, 42, 0.28)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: 58,
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: 'min(860px, 90vw)',
          height: 'min(580px, 76vh)',
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-color)',
          borderRadius: 8,
          boxShadow: '0 16px 48px rgba(0,0,0,0.2)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            height: 36,
            padding: '0 12px',
            background: 'var(--bg-toolbar)',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
            <Search size={14} color="#3574f0" />
            <span>Find in Files</span>
            <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--text-muted)' }}>
              Ctrl+Shift+F
            </span>
          </div>
          <button className="tab-close-btn" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        {/* Search controls */}
        <div
          style={{
            padding: '8px 12px',
            borderBottom: '1px solid var(--border-light)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            background: 'var(--bg-subtle)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              ref={inputRef}
              className="idea-input"
              style={{ flex: 1, height: 29, fontSize: 13 }}
              placeholder="输入要搜索的代码关键词（至少 2 个字符）..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />

            <button
              className={`toolbar-btn ${caseSensitive ? 'active' : 'outlined'}`}
              style={{ height: 29, fontWeight: 600 }}
              onClick={() => setCaseSensitive((c) => !c)}
              title="区分大小写"
            >
              Aa
            </button>

            {activeRepoPath && (
              <div style={{ display: 'inline-flex', border: '1px solid var(--border-color)', borderRadius: 4, overflow: 'hidden' }}>
                <button
                  className={`toolbar-btn ${scope === 'repo' ? 'active' : ''}`}
                  style={{ height: 27, borderRadius: 0, border: 'none' }}
                  onClick={() => setScope('repo')}
                >
                  当前仓库 ({activeRepoName || 'Repo'})
                </button>
                <button
                  className={`toolbar-btn ${scope === 'workspace' ? 'active' : ''}`}
                  style={{ height: 27, borderRadius: 0, border: 'none', borderLeft: '1px solid var(--border-color)' }}
                  onClick={() => setScope('workspace')}
                >
                  整个工作区
                </button>
              </div>
            )}
          </div>

          {/* File Type Mask Row */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11.5, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
              文件类型:
            </span>
            <div style={{ position: 'relative', width: 210 }}>
              <input
                className="idea-input"
                style={{ height: 24, fontSize: 12, paddingRight: fileMask ? 22 : 8 }}
                placeholder="自定义如 java, xml 或 *.vue"
                value={fileMask}
                onChange={(e) => setFileMask(e.target.value)}
              />
              {fileMask && (
                <button
                  onClick={() => setFileMask('')}
                  title="清空文件类型过滤"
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
            {FILE_MASK_PRESETS.map((p) => (
              <button
                key={p.label}
                className={`toolbar-btn ${fileMask.trim() === p.value ? 'active' : 'outlined'}`}
                style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                onClick={() => setFileMask(p.value)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Status line */}
        <div
          style={{
            padding: '4px 12px',
            fontSize: 11.5,
            color: 'var(--text-secondary)',
            borderBottom: '1px solid var(--border-light)',
            background: 'var(--bg-surface)',
          }}
        >
          {loading
            ? '正在搜索文件内容...'
            : query.trim().length < 2
            ? '请输入至少 2 个字符开始全局内容搜索'
            : `找到 ${matches.length} 处匹配${truncated ? '（已截断显示前 200 条）' : ''}`}
        </div>

        {/* Results */}
        <div style={{ flex: 1, overflow: 'auto', padding: '4px 0' }}>
          {matches.map((m, i) => (
            <div
              key={`${m.filePath}:${m.line}:${i}`}
              className="tree-row"
              style={{
                height: 'auto',
                padding: '5px 12px',
                borderBottom: '1px solid var(--border-light)',
                alignItems: 'flex-start',
                flexDirection: 'column',
                gap: 2,
              }}
              onClick={() => {
                onJumpToMatch(m.filePath, m.line);
                onClose();
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
                <FileCode2 size={13} color="#3574f0" style={{ flexShrink: 0 }} />
                <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{m.relativePath}</span>
                <span style={{ fontSize: 11, color: '#2563eb', fontFamily: 'var(--font-mono)' }}>
                  :{m.line}
                </span>
              </div>
              <div
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                  color: 'var(--text-secondary)',
                  paddingLeft: 19,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  width: '100%',
                }}
              >
                {highlightMatch(m.lineText)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
