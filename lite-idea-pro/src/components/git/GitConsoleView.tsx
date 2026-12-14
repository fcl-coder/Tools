import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { GitConsoleEntry } from '../../types/ipc';

export const GitConsoleView: React.FC = () => {
  const [entries, setEntries] = useState<GitConsoleEntry[]>([]);

  useEffect(() => {
    window.api.gitGetConsoleLogs().then(setEntries);
    const unsub = window.api.onGitConsoleUpdate((entry) => {
      setEntries((prev) => [...prev.slice(-249), entry]);
    });
    return unsub;
  }, []);

  const handleClear = async () => {
    await window.api.gitClearConsoleLogs();
    setEntries([]);
  };

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, background: 'var(--bg-surface)' }}>
      <div className="pane-header" style={{ height: 28 }}>
        <span>Git Command Console ({entries.length})</span>
        <button className="toolbar-btn" style={{ height: 22, padding: '0 6px' }} onClick={handleClear}>
          <Trash2 size={12} /> 清空
        </button>
      </div>
      <div
        style={{
          flex: 1,
          overflow: 'auto',
          padding: 10,
          fontFamily: 'var(--font-mono)',
          fontSize: 12,
          userSelect: 'text',
        }}
      >
        {entries.length === 0 ? (
          <div style={{ color: 'var(--text-muted)' }}>
            执行 Pull / Push / Commit / Checkout 等 Git 操作后，命令输出会显示在这里。
          </div>
        ) : (
          entries.map((e) => (
            <div
              key={e.id}
              style={{
                marginBottom: 10,
                paddingBottom: 8,
                borderBottom: '1px solid var(--border-light)',
              }}
            >
              <div style={{ display: 'flex', gap: 8, marginBottom: 3 }}>
                <span style={{ color: 'var(--text-muted)' }}>{e.timestamp}</span>
                <span style={{ color: '#1d4ed8', fontWeight: 600 }}>[{e.repoName}]</span>
                <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{e.command}</span>
                <span style={{ marginLeft: 'auto', color: e.exitCode === 0 ? '#067d17' : '#d93025' }}>
                  exit {e.exitCode} ({e.durationMs}ms)
                </span>
              </div>
              {e.stdout && (
                <pre style={{ whiteSpace: 'pre-wrap', color: 'var(--text-primary)', marginLeft: 12 }}>{e.stdout}</pre>
              )}
              {e.stderr && (
                <pre
                  style={{
                    whiteSpace: 'pre-wrap',
                    color: e.exitCode === 0 ? '#64748b' : '#d93025',
                    marginLeft: 12,
                  }}
                >
                  {e.stderr}
                </pre>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
