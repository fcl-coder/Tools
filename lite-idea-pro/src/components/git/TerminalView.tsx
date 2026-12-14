import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Square, Terminal as TerminalIcon, Trash2, X } from 'lucide-react';

interface TermChunk {
  text: string;
  stream: 'stdout' | 'stderr' | 'system';
}

interface TermTab {
  id: string;
  name: string;
  cwd: string;
  chunks: TermChunk[];
  history: string[];
  exited?: boolean;
}

interface TerminalViewProps {
  visible: boolean;
  defaultCwd: string | null;
  focusNonce: number;
}

// Strip ANSI escape sequences so Vite / npm / Python output is always clean and readable
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;

function cleanAnsi(str: string): string {
  return str.replace(ANSI_RE, '');
}

export const TerminalView: React.FC<TerminalViewProps> = ({ visible, defaultCwd, focusNonce }) => {
  const [tabs, setTabs] = useState<TermTab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [inputVal, setInputVal] = useState('');
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [tabState, setTabState] = useState<{
    basePrefix: string;
    candidates: string[];
    index: number;
  } | null>(null);

  const outputEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const initializedRef = useRef(false);

  const createNewTerminal = useCallback(
    async (cwdOverride?: string) => {
      const cwd = cwdOverride || defaultCwd || '';
      const created = await window.api.termCreate(cwd);
      const tab: TermTab = {
        id: created.id,
        name: created.name,
        cwd: created.cwd,
        chunks: [],
        history: [],
      };
      setTabs((prev) => [...prev, tab]);
      setActiveId(created.id);
      setTimeout(() => inputRef.current?.focus(), 30);
    },
    [defaultCwd]
  );

  // Subscribe to terminal output & exit once
  useEffect(() => {
    const unsubOut = window.api.onTermOutput((ev) => {
      const cleaned = cleanAnsi(ev.data);
      if (!cleaned) return;
      setTabs((prev) =>
        prev.map((t) => {
          if (t.id !== ev.id) return t;
          const nextChunks = [...t.chunks, { text: cleaned, stream: ev.stream }];
          // Cap stored chunks to keep memory super low even for verbose dev servers
          if (nextChunks.length > 1500) {
            nextChunks.splice(0, nextChunks.length - 1200);
          }
          return { ...t, chunks: nextChunks };
        })
      );
    });

    const unsubExit = window.api.onTermExit((ev) => {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === ev.id
            ? {
                ...t,
                exited: true,
                chunks: [
                  ...t.chunks,
                  { text: `\n[终端进程已退出，退出码: ${ev.exitCode ?? 0}]\n`, stream: 'system' },
                ],
              }
            : t
        )
      );
    });

    const unsubCwd = window.api.onTermCwd((ev) => {
      setTabs((prev) =>
        prev.map((t) => (t.id === ev.id ? { ...t, cwd: ev.cwd, name: ev.name } : t))
      );
    });

    return () => {
      unsubOut();
      unsubExit();
      unsubCwd();
    };
  }, []);

  // Auto-open first terminal when Terminal panel becomes visible for the first time
  useEffect(() => {
    if (visible) {
      if (!initializedRef.current && tabs.length === 0) {
        initializedRef.current = true;
        createNewTerminal();
      } else {
        setTimeout(() => inputRef.current?.focus(), 30);
      }
    }
  }, [visible, focusNonce, tabs.length, createNewTerminal]);

  const activeTab = tabs.find((t) => t.id === activeId) || tabs[0] || null;

  // Auto-scroll to bottom on new output
  useEffect(() => {
    if (visible) {
      outputEndRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [visible, activeTab?.chunks.length]);

  const handleCloseTab = async (id: string) => {
    await window.api.termClose(id);
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (activeId === id) {
        setActiveId(next.length > 0 ? next[next.length - 1].id : null);
      }
      return next;
    });
  };

  const handleRunCommand = async () => {
    if (!activeTab) return;
    const cmd = inputVal;
    setInputVal('');
    setHistoryIdx(-1);
    setTabState(null);

    if (cmd.trim()) {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? { ...t, history: [cmd, ...t.history.filter((h) => h !== cmd)].slice(0, 80) }
            : t
        )
      );
    }

    if (cmd.trim().toLowerCase() === 'cls' || cmd.trim().toLowerCase() === 'clear') {
      setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, chunks: [] } : t)));
      return;
    }

    await window.api.termWrite(activeTab.id, cmd);
  };

  const handleInterrupt = async () => {
    if (!activeTab) return;
    await window.api.termInterrupt(activeTab.id);
    inputRef.current?.focus();
  };

  const handleClear = () => {
    if (!activeTab) return;
    setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, chunks: [] } : t)));
    inputRef.current?.focus();
  };

  const handleTabComplete = async (reverse = false) => {
    if (!activeTab) return;

    // Cycle through existing candidates if pressing Tab repeatedly
    if (tabState && tabState.candidates.length > 0) {
      const len = tabState.candidates.length;
      const nextIndex = (tabState.index + (reverse ? -1 : 1) + len) % len;
      setTabState({ ...tabState, index: nextIndex });
      setInputVal(`${tabState.basePrefix}${tabState.candidates[nextIndex]}`);
      return;
    }

    const res = await window.api.termComplete(activeTab.id, inputVal);
    if (res.candidates.length === 0) return;

    const basePrefix = inputVal.slice(0, res.prefixStart);
    const first = res.candidates[0];
    setInputVal(`${basePrefix}${first}`);

    if (res.candidates.length > 1) {
      setTabState({ basePrefix, candidates: res.candidates, index: 0 });
    } else {
      setTabState(null);
    }
  };

  return (
    <div
      style={{
        display: visible ? 'flex' : 'none',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        background: 'var(--bg-surface)',
        color: 'var(--text-primary)',
      }}
    >
      {/* Terminal Tabs & Controls */}
      <div
        style={{
          height: 28,
          background: 'var(--bg-subtle)',
          borderBottom: '1px solid var(--border-light)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 8px',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, overflowX: 'auto' }}>
          {tabs.map((t, idx) => {
            const isActive = activeTab?.id === t.id;
            return (
              <div
                key={t.id}
                onClick={() => setActiveId(t.id)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  height: 22,
                  padding: '0 8px',
                  borderRadius: 4,
                  fontSize: 11.5,
                  cursor: 'pointer',
                  background: isActive ? 'var(--bg-selected)' : 'transparent',
                  color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                  fontWeight: isActive ? 500 : 400,
                }}
                title={t.cwd}
              >
                <TerminalIcon size={12} color="var(--term-prompt)" />
                <span>
                  {t.name} #{idx + 1}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCloseTab(t.id);
                  }}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    display: 'inline-flex',
                  }}
                  title="关闭并终止终端进程"
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}

          <button
            onClick={() => createNewTerminal()}
            className="toolbar-btn"
            style={{ height: 22, padding: '0 6px', fontSize: 11.5 }}
            title="在当前仓库目录新建终端"
          >
            <Plus size={13} /> 新建
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {activeTab && defaultCwd && activeTab.cwd.toLowerCase() !== defaultCwd.toLowerCase() && (
            <button
              onClick={() => {
                window.api.termWrite(activeTab.id, `cd "${defaultCwd}"`);
                inputRef.current?.focus();
              }}
              className="toolbar-btn active"
              style={{ height: 21, padding: '0 7px', fontSize: 11 }}
              title={`切换终端目录到当前选中仓库: ${defaultCwd}`}
            >
              切到当前仓库
            </button>
          )}
          {activeTab && (
            <span style={{ fontSize: 11, color: 'var(--text-muted)', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {activeTab.cwd}
            </span>
          )}
          <button
            onClick={handleInterrupt}
            disabled={!activeTab}
            className="toolbar-btn outlined"
            style={{ height: 21, padding: '0 7px', fontSize: 11, color: 'var(--term-err)' }}
            title="停止当前运行中的服务/命令 (Ctrl+C)"
          >
            <Square size={10} fill="currentColor" /> 停止 (Ctrl+C)
          </button>
          <button
            onClick={handleClear}
            disabled={!activeTab}
            className="toolbar-btn outlined"
            style={{ height: 21, padding: '0 7px', fontSize: 11 }}
            title="清空终端输出 (Ctrl+L)"
          >
            <Trash2 size={11} /> 清屏
          </button>
        </div>
      </div>

      {/* Output Scroll Area */}
      <div
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '8px 12px',
          fontFamily: 'var(--font-mono)',
          fontSize: 12.5,
          lineHeight: 1.5,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-all',
          userSelect: 'text',
        }}
        onClick={() => {
          const sel = window.getSelection()?.toString();
          if (!sel) inputRef.current?.focus();
        }}
      >
        {!activeTab ? (
          <div style={{ color: 'var(--text-muted)', marginTop: 20, textAlign: 'center' }}>
            点击左上角「+ 新建」打开 PowerShell 终端
          </div>
        ) : (
          activeTab.chunks.map((c, i) => (
            <span
              key={i}
              style={{
                color:
                  c.stream === 'stderr'
                    ? 'var(--term-err)'
                    : c.stream === 'system'
                    ? 'var(--term-sys)'
                    : 'var(--text-primary)',
              }}
            >
              {c.text}
            </span>
          ))
        )}
        <div ref={outputEndRef} />
      </div>

      {/* Tab Autocomplete Candidate Bar */}
      {tabState && tabState.candidates.length > 1 && (
        <div
          style={{
            padding: '4px 10px',
            background: 'var(--bg-toolbar)',
            borderTop: '1px solid var(--border-light)',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            overflowX: 'auto',
            fontSize: 11.5,
            fontFamily: 'var(--font-mono)',
            flexShrink: 0,
          }}
        >
          <span style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-ui)', flexShrink: 0 }}>
            Tab 切换 ({tabState.index + 1}/{tabState.candidates.length}):
          </span>
          {tabState.candidates.slice(0, 12).map((cand, idx) => (
            <span
              key={cand}
              onClick={() => {
                setInputVal(`${tabState.basePrefix}${cand}`);
                setTabState(null);
                inputRef.current?.focus();
              }}
              style={{
                padding: '1px 6px',
                borderRadius: 3,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                background: idx === tabState.index ? 'var(--bg-selected-strong)' : 'var(--bg-surface)',
                color: idx === tabState.index ? '#ffffff' : 'var(--text-primary)',
                border: '1px solid var(--border-color)',
              }}
            >
              {cand}
            </span>
          ))}
        </div>
      )}

      {/* Command Input Bar */}
      <div
        style={{
          height: 32,
          background: 'var(--bg-subtle)',
          borderTop: '1px solid var(--border-color)',
          display: 'flex',
          alignItems: 'center',
          padding: '0 10px',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <span
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 12,
            color: 'var(--term-prompt)',
            fontWeight: 600,
            whiteSpace: 'nowrap',
          }}
        >
          PS {activeTab?.name || ''}&gt;
        </span>
        <input
          ref={inputRef}
          value={inputVal}
          spellCheck={false}
          autoComplete="off"
          disabled={!activeTab || activeTab.exited}
          onChange={(e) => {
            setInputVal(e.target.value);
            setTabState(null);
          }}
          placeholder="输入命令并回车执行（支持 Tab 自动补全，↑↓ 翻历史，空输入按 Ctrl+C 停止服务）..."
          style={{
            flex: 1,
            height: 24,
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-mono)',
            fontSize: 12.5,
          }}
          onKeyDown={(e) => {
            if (e.key === 'Tab') {
              e.preventDefault();
              handleTabComplete(e.shiftKey);
              return;
            }
            if (e.key === 'Escape' && tabState) {
              e.preventDefault();
              setTabState(null);
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              handleRunCommand();
              return;
            }
            if (e.key === 'ArrowUp' && activeTab && activeTab.history.length > 0) {
              e.preventDefault();
              const nextIdx = Math.min(historyIdx + 1, activeTab.history.length - 1);
              setHistoryIdx(nextIdx);
              setInputVal(activeTab.history[nextIdx]);
              return;
            }
            if (e.key === 'ArrowDown' && activeTab) {
              e.preventDefault();
              if (historyIdx <= 0) {
                setHistoryIdx(-1);
                setInputVal('');
              } else {
                const nextIdx = historyIdx - 1;
                setHistoryIdx(nextIdx);
                setInputVal(activeTab.history[nextIdx]);
              }
              return;
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !inputVal) {
              const sel = window.getSelection()?.toString();
              if (!sel) {
                e.preventDefault();
                handleInterrupt();
              }
              return;
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
              e.preventDefault();
              handleClear();
            }
          }}
        />
      </div>
    </div>
  );
};
