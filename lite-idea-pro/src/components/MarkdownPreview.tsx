import React, { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import { RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';

interface MarkdownPreviewProps {
  content: string;
  hasLeftBorder?: boolean;
}

let mermaidInitialized = false;
let mermaidRenderSeq = 1;

export const MarkdownPreview: React.FC<MarkdownPreviewProps> = ({ content, hasLeftBorder }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [zoomSvg, setZoomSvg] = useState<string | null>(null);
  const [zoomScale, setZoomScale] = useState(1);

  const html = useMemo(() => {
    return marked.parse(content, { async: false }) as string;
  }, [content]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const codeNodes = Array.from(root.querySelectorAll('pre > code.language-mermaid'));
    if (codeNodes.length === 0) return;

    let cancelled = false;

    const timer = setTimeout(async () => {
      try {
        const mod = await import('mermaid');
        const mermaid = mod.default;

        if (!mermaidInitialized) {
          mermaid.initialize({
            startOnLoad: false,
            theme: 'default',
            securityLevel: 'loose',
            flowchart: {
              htmlLabels: true,
              useMaxWidth: false,
              curve: 'basis',
            },
          });
          mermaidInitialized = true;
        }

        if (cancelled) return;

        for (const codeEl of codeNodes) {
          if (cancelled) return;
          const preEl = codeEl.parentElement;
          if (!preEl || !preEl.parentElement) continue;

          const diagramSource = codeEl.textContent || '';
          const wrapper = document.createElement('div');
          wrapper.style.cssText =
            'position:relative; margin:14px 0; padding:14px; background:#ffffff; border:1px solid #dcdfe4; border-radius:6px; overflow:auto;';

          try {
            const id = `mmd-svg-${mermaidRenderSeq++}`;
            const { svg } = await mermaid.render(id, diagramSource);
            if (cancelled) return;

            const svgHost = document.createElement('div');
            svgHost.style.cssText = 'display:flex; justify-content:center; min-width:max-content;';
            svgHost.innerHTML = svg;

            const zoomBtn = document.createElement('button');
            zoomBtn.textContent = '放大查看';
            zoomBtn.title = '全屏缩放查看流程图';
            zoomBtn.style.cssText =
              'position:sticky; left:0; float:right; padding:2px 8px; font-size:11px; border:1px solid #dcdfe4; border-radius:4px; background:#f7f8fa; color:#2b2d30; cursor:pointer; margin-bottom:6px;';
            zoomBtn.onclick = () => {
              setZoomScale(1);
              setZoomSvg(svg);
            };

            wrapper.appendChild(zoomBtn);
            wrapper.appendChild(svgHost);
            preEl.replaceWith(wrapper);
          } catch (err: any) {
            // Keep source readable and show syntax hint below if user is mid-editing
            const errBanner = document.createElement('div');
            errBanner.style.cssText =
              'margin-top:6px; padding:6px 8px; font-size:11.5px; color:#b91c1c; background:#fef2f2; border:1px solid #fecaca; border-radius:4px;';
            errBanner.textContent = `Mermaid 语法解析提示: ${err?.message || String(err)}`;
            preEl.insertAdjacentElement('afterend', errBanner);
          }
        }
      } catch {
        // ignore dynamic import errors
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [html]);

  useEffect(() => {
    if (!zoomSvg) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomSvg(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomSvg]);

  return (
    <>
      <div
        ref={containerRef}
        className="md-preview"
        style={{ borderLeft: hasLeftBorder ? '1px solid var(--border-color)' : 'none' }}
        dangerouslySetInnerHTML={{ __html: html }}
      />

      {zoomSvg && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9995,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
          onClick={() => setZoomSvg(null)}
        >
          <div
            style={{
              width: '92vw',
              height: '88vh',
              background: '#fff',
              borderRadius: 8,
              border: '1px solid var(--border-color)',
              boxShadow: '0 20px 60px rgba(0,0,0,0.25)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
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
              <span style={{ fontWeight: 600, fontSize: 12.5 }}>流程图大图预览（滚轮或按钮缩放）</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  className="toolbar-btn outlined"
                  style={{ height: 24 }}
                  onClick={() => setZoomScale((s) => Math.max(0.3, Number((s - 0.15).toFixed(2))))}
                >
                  <ZoomOut size={13} />
                </button>
                <span style={{ fontSize: 12, minWidth: 44, textAlign: 'center' }}>
                  {Math.round(zoomScale * 100)}%
                </span>
                <button
                  className="toolbar-btn outlined"
                  style={{ height: 24 }}
                  onClick={() => setZoomScale((s) => Math.min(3, Number((s + 0.15).toFixed(2))))}
                >
                  <ZoomIn size={13} />
                </button>
                <button
                  className="toolbar-btn outlined"
                  style={{ height: 24 }}
                  onClick={() => setZoomScale(1)}
                  title="重置 100%"
                >
                  <RotateCcw size={12} /> 100%
                </button>
                <button className="tab-close-btn" onClick={() => setZoomSvg(null)}>
                  <X size={15} />
                </button>
              </div>
            </div>

            <div
              style={{
                flex: 1,
                overflow: 'auto',
                padding: 24,
                background: '#ffffff',
              }}
              onWheel={(e) => {
                if (e.ctrlKey) {
                  e.preventDefault();
                  setZoomScale((s) =>
                    Math.max(0.3, Math.min(3, Number((s + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2))))
                  );
                }
              }}
            >
              <div
                style={{
                  transform: `scale(${zoomScale})`,
                  transformOrigin: 'top left',
                  display: 'inline-block',
                }}
                dangerouslySetInnerHTML={{ __html: zoomSvg }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};
