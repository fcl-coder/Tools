import React, { useEffect, useMemo, useState } from 'react';
import { Check, GitMerge, X } from 'lucide-react';

interface MergeConflictModalProps {
  open: boolean;
  repoPath: string | null;
  filePath: string | null;
  onClose: () => void;
  onResolved: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

interface ConflictSegment {
  type: 'common' | 'conflict';
  id: number;
  text?: string;
  oursLabel?: string;
  theirsLabel?: string;
  ours?: string;
  theirs?: string;
}

type ResolutionChoice = 'ours' | 'theirs' | 'both';

function parseConflictFile(raw: string): ConflictSegment[] {
  const lines = raw.split(/\r?\n/);
  const segments: ConflictSegment[] = [];
  let commonBuf: string[] = [];
  let idSeq = 1;
  let i = 0;

  const flushCommon = () => {
    if (commonBuf.length > 0) {
      segments.push({ type: 'common', id: idSeq++, text: commonBuf.join('\n') });
      commonBuf = [];
    }
  };

  while (i < lines.length) {
    if (lines[i].startsWith('<<<<<<<')) {
      flushCommon();
      const oursLabel = lines[i].replace(/^<<<<<<<\s*/, '').trim() || 'HEAD (本地)';
      i++;
      const oursLines: string[] = [];
      const theirsLines: string[] = [];
      let inTheirs = false;
      let theirsLabel = 'Incoming (远端)';

      while (i < lines.length) {
        if (!inTheirs && lines[i].startsWith('=======')) {
          inTheirs = true;
          i++;
          continue;
        }
        if (inTheirs && lines[i].startsWith('>>>>>>>')) {
          theirsLabel = lines[i].replace(/^>>>>>>>\s*/, '').trim() || 'Incoming (远端)';
          i++;
          break;
        }
        if (inTheirs) theirsLines.push(lines[i]);
        else oursLines.push(lines[i]);
        i++;
      }

      segments.push({
        type: 'conflict',
        id: idSeq++,
        oursLabel,
        theirsLabel,
        ours: oursLines.join('\n'),
        theirs: theirsLines.join('\n'),
      });
    } else {
      commonBuf.push(lines[i]);
      i++;
    }
  }

  flushCommon();
  return segments;
}

export const MergeConflictModal: React.FC<MergeConflictModalProps> = ({
  open,
  repoPath,
  filePath,
  onClose,
  onResolved,
  onNotify,
}) => {
  const [rawContent, setRawContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [choices, setChoices] = useState<Record<number, ResolutionChoice>>({});
  const [manualEdits, setManualEdits] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!open || !repoPath || !filePath) return;
    let cancelled = false;
    setLoading(true);
    setChoices({});
    setManualEdits({});
    window.api
      .gitGetConflictFile(repoPath, filePath)
      .then((res) => {
        if (!cancelled) {
          setRawContent(res.content || '');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, repoPath, filePath]);

  const segments = useMemo(() => parseConflictFile(rawContent), [rawContent]);
  const conflicts = useMemo(() => segments.filter((s) => s.type === 'conflict'), [segments]);

  if (!open || !repoPath || !filePath) return null;

  const getResolvedText = (seg: ConflictSegment): string | null => {
    if (seg.type === 'common') return seg.text ?? '';
    if (manualEdits[seg.id] !== undefined) return manualEdits[seg.id];
    const ch = choices[seg.id];
    if (!ch) return null;
    if (ch === 'ours') return seg.ours ?? '';
    if (ch === 'theirs') return seg.theirs ?? '';
    return [seg.ours, seg.theirs].filter(Boolean).join('\n');
  };

  const resolvedCount = conflicts.filter((c) => getResolvedText(c) !== null).length;

  const applyAll = (choice: ResolutionChoice) => {
    const next: Record<number, ResolutionChoice> = {};
    for (const c of conflicts) next[c.id] = choice;
    setChoices(next);
    setManualEdits({});
  };

  const handleSave = async () => {
    if (resolvedCount < conflicts.length) {
      onNotify(`还有 ${conflicts.length - resolvedCount} 处冲突未选择解决方案`, 'error');
      return;
    }
    const finalText = segments
      .map((s) => getResolvedText(s) ?? '')
      .join('\n');

    setSaving(true);
    try {
      const res = await window.api.gitResolveConflictFile(repoPath, filePath, finalText);
      if (res.ok) {
        onNotify(`已解决冲突并暂存 (git add): ${filePath}`, 'success');
        onResolved();
        onClose();
      } else {
        onNotify(`保存失败: ${res.error}`, 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9992,
        background: 'rgba(15, 23, 42, 0.42)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 18,
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: '94vw',
          height: '88vh',
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-color)',
          borderRadius: 8,
          boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <GitMerge size={15} color="#d93025" />
            <span style={{ fontWeight: 700, fontSize: 13 }}>三方合并冲突解决器 (3-Way Merge)</span>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-secondary)' }}>
              {filePath}
            </span>
            <span className="repo-badge dirty">
              已解决 {resolvedCount} / {conflicts.length} 处冲突
            </span>
          </div>
          <button className="tab-close-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {/* Action Toolbar */}
        <div
          style={{
            padding: '7px 14px',
            background: 'var(--bg-subtle)',
            borderBottom: '1px solid var(--border-light)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="toolbar-btn outlined" onClick={() => applyAll('ours')}>
              全部采纳左侧 (Ours)
            </button>
            <button className="toolbar-btn outlined" onClick={() => applyAll('theirs')}>
              全部采纳右侧 (Theirs)
            </button>
            <button className="toolbar-btn outlined" onClick={() => applyAll('both')}>
              全部双向保留 (Both)
            </button>
          </div>
          <button
            className="toolbar-btn primary"
            disabled={saving || loading || resolvedCount < conflicts.length}
            onClick={handleSave}
          >
            <Check size={13} /> 保存并标记已解决 (git add)
          </button>
        </div>

        {/* 3-Column Header */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1.15fr 1fr',
            background: 'var(--bg-toolbar)',
            borderBottom: '1px solid var(--border-color)',
            fontSize: 11.5,
            fontWeight: 600,
            color: 'var(--text-secondary)',
          }}
        >
          <div style={{ padding: '5px 10px', borderRight: '1px solid var(--border-color)' }}>
            左侧 · 本地修改 (Ours / HEAD)
          </div>
          <div style={{ padding: '5px 10px', borderRight: '1px solid var(--border-color)', color: 'var(--accent)' }}>
            中间 · 合并结果 (Result · 可直接编辑)
          </div>
          <div style={{ padding: '5px 10px' }}>右侧 · 远端合入 (Theirs)</div>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflow: 'auto', fontFamily: 'var(--font-mono)', fontSize: 12, userSelect: 'text' }}>
          {loading ? (
            <div className="empty-state">加载冲突文件中...</div>
          ) : conflicts.length === 0 ? (
            <div className="empty-state">
              <div>未检测到 &lt;&lt;&lt;&lt;&lt;&lt;&lt; 冲突标记</div>
              <button className="toolbar-btn primary" onClick={handleSave}>
                直接标记为已解决 (git add)
              </button>
            </div>
          ) : (
            segments.map((seg) => {
              if (seg.type === 'common') {
                return (
                  <div
                    key={seg.id}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1.15fr 1fr',
                      borderBottom: '1px solid var(--border-light)',
                      opacity: 0.72,
                    }}
                  >
                    <pre style={{ padding: '6px 10px', margin: 0, whiteSpace: 'pre-wrap', borderRight: '1px solid var(--border-light)' }}>
                      {seg.text}
                    </pre>
                    <pre style={{ padding: '6px 10px', margin: 0, whiteSpace: 'pre-wrap', borderRight: '1px solid var(--border-light)' }}>
                      {seg.text}
                    </pre>
                    <pre style={{ padding: '6px 10px', margin: 0, whiteSpace: 'pre-wrap' }}>
                      {seg.text}
                    </pre>
                  </div>
                );
              }

              const curResolved = getResolvedText(seg);
              const ch = choices[seg.id];

              return (
                <div
                  key={seg.id}
                  style={{
                    borderTop: '2px solid #f59e0b',
                    borderBottom: '2px solid #f59e0b',
                    margin: '6px 0',
                  }}
                >
                  {/* Conflict action strip */}
                  <div
                    style={{
                      padding: '4px 10px',
                      background: curResolved !== null ? 'var(--diff-add-bg)' : 'var(--diff-del-bg)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontFamily: 'var(--font-ui)',
                      fontSize: 11.5,
                    }}
                  >
                    <span style={{ fontWeight: 600 }}>
                      {curResolved !== null ? '✅ 已选择方案' : '⚠️ 待解决冲突块'}（{seg.oursLabel} vs {seg.theirsLabel}）
                    </span>
                    <div style={{ display: 'flex', gap: 5 }}>
                      <button
                        className={`toolbar-btn ${ch === 'ours' ? 'primary' : 'outlined'}`}
                        style={{ height: 21, padding: '0 7px', fontSize: 11 }}
                        onClick={() => {
                          setChoices((p) => ({ ...p, [seg.id]: 'ours' }));
                          setManualEdits((m) => {
                            const next = { ...m };
                            delete next[seg.id];
                            return next;
                          });
                        }}
                      >
                        采纳左侧 &gt;&gt;
                      </button>
                      <button
                        className={`toolbar-btn ${ch === 'both' ? 'primary' : 'outlined'}`}
                        style={{ height: 21, padding: '0 7px', fontSize: 11 }}
                        onClick={() => {
                          setChoices((p) => ({ ...p, [seg.id]: 'both' }));
                          setManualEdits((m) => {
                            const next = { ...m };
                            delete next[seg.id];
                            return next;
                          });
                        }}
                      >
                        双向保留
                      </button>
                      <button
                        className={`toolbar-btn ${ch === 'theirs' ? 'primary' : 'outlined'}`}
                        style={{ height: 21, padding: '0 7px', fontSize: 11 }}
                        onClick={() => {
                          setChoices((p) => ({ ...p, [seg.id]: 'theirs' }));
                          setManualEdits((m) => {
                            const next = { ...m };
                            delete next[seg.id];
                            return next;
                          });
                        }}
                      >
                        &lt;&lt; 采纳右侧
                      </button>
                    </div>
                  </div>

                  {/* 3 columns */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.15fr 1fr' }}>
                    <pre
                      style={{
                        padding: '8px 10px',
                        margin: 0,
                        whiteSpace: 'pre-wrap',
                        background: 'var(--diff-hunk-bg)',
                        borderRight: '1px solid var(--border-color)',
                      }}
                    >
                      {seg.ours || '（空）'}
                    </pre>
                    <div style={{ borderRight: '1px solid var(--border-color)', background: 'var(--bg-surface)', padding: 4 }}>
                      <textarea
                        value={curResolved ?? ''}
                        placeholder="点击上方按钮选择左侧/右侧/双向，或直接在此手动编辑最终结果..."
                        onChange={(e) => setManualEdits((m) => ({ ...m, [seg.id]: e.target.value }))}
                        style={{
                          width: '100%',
                          minHeight: Math.max(72, ((curResolved ?? seg.ours ?? '').split('\n').length + 1) * 19),
                          border: '1px solid var(--border-light)',
                          borderRadius: 3,
                          padding: 6,
                          background: 'var(--bg-surface)',
                          color: 'var(--text-primary)',
                          fontFamily: 'var(--font-mono)',
                          fontSize: 12,
                          resize: 'vertical',
                          outline: 'none',
                        }}
                      />
                    </div>
                    <pre
                      style={{
                        padding: '8px 10px',
                        margin: 0,
                        whiteSpace: 'pre-wrap',
                        background: 'var(--diff-add-bg)',
                      }}
                    >
                      {seg.theirs || '（空）'}
                    </pre>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
