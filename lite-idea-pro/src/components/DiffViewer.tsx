import React, { useMemo, useState } from 'react';
import { Columns, Rows3, X } from 'lucide-react';

interface DiffViewerProps {
  title?: string;
  diffText: string;
  loading?: boolean;
  onClose?: () => void;
}

interface ParsedDiffLine {
  type: 'add' | 'del' | 'hunk' | 'meta' | 'ctx';
  oldNo: string;
  newNo: string;
  text: string;
}

interface SideBySideRow {
  kind: 'pair' | 'hunk' | 'meta';
  bannerText?: string;
  left?: { no: string; text: string; type: 'del' | 'ctx' | 'empty' };
  right?: { no: string; text: string; type: 'add' | 'ctx' | 'empty' };
}

const DIFF_MODE_KEY = 'lite-idea-git:diffMode';

function parseUnifiedDiff(diffText: string): ParsedDiffLine[] {
  const rawLines = diffText.split(/\r?\n/);
  const result: ParsedDiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;

  for (const line of rawLines) {
    if (
      line.startsWith('diff --git') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('new file') ||
      line.startsWith('deleted file') ||
      line.startsWith('rename ') ||
      line.startsWith('similarity ')
    ) {
      result.push({ type: 'meta', oldNo: '', newNo: '', text: line });
      continue;
    }

    const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      oldLine = parseInt(hunkMatch[1], 10);
      newLine = parseInt(hunkMatch[2], 10);
      result.push({ type: 'hunk', oldNo: '...', newNo: '...', text: line });
      continue;
    }

    if (line.startsWith('+')) {
      result.push({ type: 'add', oldNo: '', newNo: String(newLine++), text: line });
    } else if (line.startsWith('-')) {
      result.push({ type: 'del', oldNo: String(oldLine++), newNo: '', text: line });
    } else {
      result.push({
        type: 'ctx',
        oldNo: oldLine > 0 ? String(oldLine++) : '',
        newNo: newLine > 0 ? String(newLine++) : '',
        text: line,
      });
    }
  }

  return result;
}

function buildSideBySide(lines: ParsedDiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let i = 0;

  while (i < lines.length) {
    const cur = lines[i];
    if (cur.type === 'meta') {
      rows.push({ kind: 'meta', bannerText: cur.text });
      i++;
      continue;
    }
    if (cur.type === 'hunk') {
      rows.push({ kind: 'hunk', bannerText: cur.text });
      i++;
      continue;
    }
    if (cur.type === 'ctx') {
      const code = cur.text.startsWith(' ') ? cur.text.slice(1) : cur.text;
      rows.push({
        kind: 'pair',
        left: { no: cur.oldNo, text: code, type: 'ctx' },
        right: { no: cur.newNo, text: code, type: 'ctx' },
      });
      i++;
      continue;
    }

    // Collect contiguous del/add block and pair them side by side
    const dels: ParsedDiffLine[] = [];
    const adds: ParsedDiffLine[] = [];
    while (i < lines.length && (lines[i].type === 'del' || lines[i].type === 'add')) {
      if (lines[i].type === 'del') dels.push(lines[i]);
      else adds.push(lines[i]);
      i++;
    }

    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      const d = dels[k];
      const a = adds[k];
      rows.push({
        kind: 'pair',
        left: d
          ? { no: d.oldNo, text: d.text.slice(1), type: 'del' }
          : { no: '', text: '', type: 'empty' },
        right: a
          ? { no: a.newNo, text: a.text.slice(1), type: 'add' }
          : { no: '', text: '', type: 'empty' },
      });
    }
  }

  return rows;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({ title, diffText, loading, onClose }) => {
  const [mode, setMode] = useState<'unified' | 'split'>(() => {
    const saved = localStorage.getItem(DIFF_MODE_KEY);
    return saved === 'split' ? 'split' : 'unified';
  });

  const switchMode = (next: 'unified' | 'split') => {
    setMode(next);
    localStorage.setItem(DIFF_MODE_KEY, next);
  };

  const lines = useMemo(() => (diffText ? parseUnifiedDiff(diffText) : []), [diffText]);
  const splitRows = useMemo(
    () => (mode === 'split' ? buildSideBySide(lines) : []),
    [mode, lines]
  );

  return (
    <div className="diff-viewer">
      <div className="diff-toolbar">
        <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title || 'Diff'}
        </span>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <button
            className={`toolbar-btn ${mode === 'unified' ? 'active' : ''}`}
            style={{ height: 21, padding: '0 6px', fontSize: 11 }}
            onClick={() => switchMode('unified')}
            title="单栏 Unified Diff"
          >
            <Rows3 size={12} /> 单栏
          </button>
          <button
            className={`toolbar-btn ${mode === 'split' ? 'active' : ''}`}
            style={{ height: 21, padding: '0 6px', fontSize: 11 }}
            onClick={() => switchMode('split')}
            title="左右对照 Side-by-Side Diff"
          >
            <Columns size={12} /> 左右对照
          </button>
          {onClose && (
            <button className="tab-close-btn" onClick={onClose} title="关闭 Diff 预览">
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="empty-state" style={{ fontSize: 12 }}>
          加载 Diff 中...
        </div>
      ) : !diffText.trim() ? (
        <div className="empty-state" style={{ fontSize: 12 }}>
          暂无差异内容
        </div>
      ) : mode === 'unified' ? (
        <div className="diff-scroll">
          {lines.map((l, idx) => (
            <div key={idx} className={`diff-line ${l.type}`}>
              <span className="diff-gutter">{l.oldNo}</span>
              <span className="diff-gutter">{l.newNo}</span>
              <span className="diff-code">{l.text}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="diff-scroll">
          {splitRows.map((row, idx) => {
            if (row.kind === 'meta' || row.kind === 'hunk') {
              return (
                <div key={idx} className={`diff-line ${row.kind}`}>
                  <span className="diff-code" style={{ paddingLeft: 10 }}>
                    {row.bannerText}
                  </span>
                </div>
              );
            }
            const l = row.left!;
            const r = row.right!;
            return (
              <div key={idx} style={{ display: 'flex', minWidth: '100%' }}>
                {/* Left (Old) */}
                <div
                  className={`diff-line ${l.type === 'del' ? 'del' : ''}`}
                  style={{
                    width: '50%',
                    minWidth: 0,
                    borderRight: '1px solid var(--border-color)',
                    background: l.type === 'empty' ? 'var(--diff-empty-bg)' : undefined,
                  }}
                >
                  <span className="diff-gutter">{l.no}</span>
                  <span
                    className="diff-code"
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {l.text}
                  </span>
                </div>
                {/* Right (New) */}
                <div
                  className={`diff-line ${r.type === 'add' ? 'add' : ''}`}
                  style={{
                    width: '50%',
                    minWidth: 0,
                    background: r.type === 'empty' ? 'var(--diff-empty-bg)' : undefined,
                  }}
                >
                  <span className="diff-gutter">{r.no}</span>
                  <span
                    className="diff-code"
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {r.text}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
