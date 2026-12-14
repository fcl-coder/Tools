import React, { useEffect, useRef, useState } from 'react';
import { EditorState, Extension } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { defaultHighlightStyle, syntaxHighlighting, bracketMatching, foldGutter } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { java } from '@codemirror/lang-java';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import { sql } from '@codemirror/lang-sql';
import { cpp } from '@codemirror/lang-cpp';
import { rust } from '@codemirror/lang-rust';
import { go } from '@codemirror/lang-go';
import { Columns, Eye, FileCode2, RefreshCw, Save, X } from 'lucide-react';
import { getFileName } from '../utils/format';
import { OfficePreview } from './OfficePreview';
import { MarkdownPreview } from './MarkdownPreview';

export const OFFICE_EXT_RE = /\.(docx|doc|xlsx|xls|xlsm|pptx|ppt)$/i;
const MD_MODE_KEY = 'lite-idea-git:mdMode';
const MD_SPLIT_KEY = 'lite-idea-git:mdSplitPct';

export interface OpenTab {
  path: string;
  content: string;
  savedContent: string;
  isBinary: boolean;
  tooLarge: boolean;
  size: number;
  lineEnding: 'LF' | 'CRLF';
}

interface CodeEditorPaneProps {
  tabs: OpenTab[];
  activePath: string | null;
  jumpTarget?: { path: string; line: number; nonce: number } | null;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onChangeContent: (path: string, content: string) => void;
  onSaveFile: (path: string) => void;
  onReloadFile?: (path: string) => void;
  onCursorChange?: (pos: { line: number; col: number }) => void;
}

function getLanguageExtension(filePath: string): Extension[] {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.ts')) return [javascript({ typescript: true })];
  if (lower.endsWith('.tsx')) return [javascript({ typescript: true, jsx: true })];
  if (lower.endsWith('.jsx')) return [javascript({ jsx: true })];
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return [javascript()];
  if (lower.endsWith('.py')) return [python()];
  if (lower.endsWith('.java') || lower.endsWith('.kt')) return [java()];
  if (lower.endsWith('.json')) return [json()];
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return [markdown()];
  if (lower.endsWith('.html') || lower.endsWith('.htm') || lower.endsWith('.vue')) return [html()];
  if (lower.endsWith('.css') || lower.endsWith('.scss') || lower.endsWith('.less')) return [css()];
  if (lower.endsWith('.xml') || lower.endsWith('.svg') || lower.endsWith('.pom')) return [xml()];
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return [yaml()];
  if (lower.endsWith('.sql')) return [sql()];
  if (lower.endsWith('.c') || lower.endsWith('.h') || lower.endsWith('.cpp') || lower.endsWith('.hpp')) return [cpp()];
  if (lower.endsWith('.rs')) return [rust()];
  if (lower.endsWith('.go')) return [go()];
  return [];
}

const ideaLightTheme = EditorView.theme({
  '&': {
    backgroundColor: 'var(--bg-surface)',
    color: 'var(--text-primary)',
  },
  '.cm-content': {
    caretColor: 'var(--text-primary)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--text-primary)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-toolbar)',
    color: 'var(--text-muted)',
    borderRight: '1px solid var(--border-light)',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--cm-active-line)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--cm-active-gutter)',
    color: 'var(--text-primary)',
  },
});

export const CodeEditorPane: React.FC<CodeEditorPaneProps> = ({
  tabs,
  activePath,
  jumpTarget,
  onSelectTab,
  onCloseTab,
  onChangeContent,
  onSaveFile,
  onReloadFile,
  onCursorChange,
}) => {
  const activeTab = tabs.find((t) => t.path === activePath) || null;
  const isMarkdown = activeTab ? /\.(md|markdown)$/i.test(activeTab.path) : false;
  const isOffice = activeTab ? OFFICE_EXT_RE.test(activeTab.path) : false;
  const [mdMode, setMdMode] = useState<'split' | 'preview' | 'edit'>(() => {
    const saved = localStorage.getItem(MD_MODE_KEY);
    return saved === 'edit' || saved === 'preview' ? saved : 'split';
  });
  const [mdSplitPct, setMdSplitPct] = useState(() => {
    const saved = Number(localStorage.getItem(MD_SPLIT_KEY));
    return saved >= 20 && saved <= 80 ? saved : 50;
  });

  useEffect(() => {
    localStorage.setItem(MD_MODE_KEY, mdMode);
  }, [mdMode]);

  useEffect(() => {
    localStorage.setItem(MD_SPLIT_KEY, String(Math.round(mdSplitPct)));
  }, [mdSplitPct]);

  const [reloadNonce, setReloadNonce] = useState(0);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const cmHostRef = useRef<HTMLDivElement | null>(null);

  const startMdSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setMdSplitPct(Math.max(20, Math.min(80, pct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChangeContent);
  const onSaveRef = useRef(onSaveFile);
  const onCursorRef = useRef(onCursorChange);
  onChangeRef.current = onChangeContent;
  onSaveRef.current = onSaveFile;
  onCursorRef.current = onCursorChange;

  const showEditor =
    activeTab && !isOffice && !activeTab.isBinary && !activeTab.tooLarge && (!isMarkdown || mdMode !== 'preview');
  const showPreview =
    activeTab && !isOffice && !activeTab.isBinary && !activeTab.tooLarge && isMarkdown && mdMode !== 'edit';

  useEffect(() => {
    if (!showEditor || !cmHostRef.current || !activeTab) {
      viewRef.current?.destroy();
      viewRef.current = null;
      return;
    }

    const currentFilePath = activeTab.path;

    const saveKeymap = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          onSaveRef.current(currentFilePath);
          return true;
        },
      },
    ]);

    const state = EditorState.create({
      doc: activeTab.content,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        foldGutter(),
        history(),
        bracketMatching(),
        highlightSelectionMatches(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        ideaLightTheme,
        ...getLanguageExtension(currentFilePath),
        saveKeymap,
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(currentFilePath, update.state.doc.toString());
          }
          if (update.selectionSet && onCursorRef.current) {
            const head = update.state.selection.main.head;
            const line = update.state.doc.lineAt(head);
            onCursorRef.current({ line: line.number, col: head - line.from + 1 });
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: cmHostRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Recreate editor instance when switching active file or toggling editor visibility
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.path, showEditor, reloadNonce]);

  // Jump to specific line when requested (e.g., from Find in Files)
  useEffect(() => {
    if (!jumpTarget || !viewRef.current || !activeTab || jumpTarget.path !== activeTab.path) return;
    const view = viewRef.current;
    const clampedLine = Math.max(1, Math.min(jumpTarget.line, view.state.doc.lines));
    const lineInfo = view.state.doc.line(clampedLine);
    view.dispatch({
      selection: { anchor: lineInfo.from },
      effects: EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
    });
    view.focus();
  }, [jumpTarget, activeTab?.path]);

  if (!activeTab) {
    return (
      <div className="editor-area">
        <div className="empty-state">
          <FileCode2 size={36} color="#94a3b8" />
          <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-primary)' }}>
            轻量代码与 Markdown 编辑器
          </div>
          <div style={{ maxWidth: 420, lineHeight: 1.6 }}>
            从左侧 Project 树点击任意代码或 Markdown 文件即可预览与编辑（零编译、零索引，Ctrl+S 保存）。
            下方 Git 面板可直接管理多项目仓库。
          </div>
        </div>
      </div>
    );
  }

  const isDirty = activeTab.content !== activeTab.savedContent;

  return (
    <div className="editor-area">
      <div className="editor-tabs">
        {tabs.map((tab) => {
          const tabDirty = tab.content !== tab.savedContent;
          return (
            <div
              key={tab.path}
              className={`editor-tab ${tab.path === activeTab.path ? 'active' : ''}`}
              onClick={() => onSelectTab(tab.path)}
              title={tab.path}
            >
              <span>{getFileName(tab.path)}</span>
              {tabDirty && <span className="tab-dirty-dot" title="未保存修改" />}
              <button
                className="tab-close-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.path);
                }}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>

      <div className="editor-subbar">
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {activeTab.path}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {isMarkdown && (
            <>
              <button
                className={`toolbar-btn ${mdMode === 'edit' ? 'active' : ''}`}
                style={{ height: 22, padding: '0 6px' }}
                onClick={() => setMdMode('edit')}
                title="仅编辑"
              >
                <FileCode2 size={12} /> 编辑
              </button>
              <button
                className={`toolbar-btn ${mdMode === 'split' ? 'active' : ''}`}
                style={{ height: 22, padding: '0 6px' }}
                onClick={() => setMdMode('split')}
                title="分屏编辑与预览"
              >
                <Columns size={12} /> 分屏
              </button>
              <button
                className={`toolbar-btn ${mdMode === 'preview' ? 'active' : ''}`}
                style={{ height: 22, padding: '0 6px' }}
                onClick={() => setMdMode('preview')}
                title="仅预览 Markdown"
              >
                <Eye size={12} /> 预览
              </button>
              <div className="toolbar-divider" />
            </>
          )}

          {onReloadFile && (
            <button
              className="toolbar-btn"
              style={{ height: 22, padding: '0 6px' }}
              onClick={async () => {
                await onReloadFile(activeTab.path);
                setReloadNonce((n) => n + 1);
              }}
              title="从磁盘重新加载最新内容"
            >
              <RefreshCw size={12} />
            </button>
          )}
          <button
            className={`toolbar-btn ${isDirty ? 'primary' : 'outlined'}`}
            style={{ height: 22, padding: '0 8px' }}
            disabled={!isDirty}
            onClick={() => onSaveFile(activeTab.path)}
            title="保存文件 (Ctrl+S)"
          >
            <Save size={12} /> 保存
          </button>
        </div>
      </div>

      <div ref={splitContainerRef} className="editor-content-wrap">
        {isOffice ? (
          <OfficePreview filePath={activeTab.path} />
        ) : activeTab.tooLarge ? (
          <div className="empty-state">
            <div>文件过大（{(activeTab.size / 1024 / 1024).toFixed(2)} MB），为保持极低内存占用已跳过加载。</div>
          </div>
        ) : activeTab.isBinary ? (
          <div className="empty-state">
            <div>二进制文件，不支持文本预览（{(activeTab.size / 1024).toFixed(1)} KB）。</div>
          </div>
        ) : (
          <>
            {showEditor && (
              <div
                ref={cmHostRef}
                className="cm-container"
                style={showPreview ? { flex: 'none', width: `${mdSplitPct}%` } : undefined}
              />
            )}
            {showEditor && showPreview && (
              <div className="resizer-v" onMouseDown={startMdSplitResize} title="拖动调整编辑区与预览区比例" />
            )}
            {showPreview && (
              <MarkdownPreview content={activeTab.content} hasLeftBorder={false} />
            )}
          </>
        )}
      </div>
    </div>
  );
};
