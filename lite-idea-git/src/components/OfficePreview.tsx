import React, { useEffect, useState } from 'react';
import { ExternalLink, FileSpreadsheet, FileText, Presentation } from 'lucide-react';
import type { OfficePreviewResult } from '../types/ipc';

interface OfficePreviewProps {
  filePath: string;
}

function excelColName(idx: number): string {
  let n = idx;
  let s = '';
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

export const OfficePreview: React.FC<OfficePreviewProps> = ({ filePath }) => {
  const [data, setData] = useState<OfficePreviewResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeSheet, setActiveSheet] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setActiveSheet(0);
    window.api
      .readOfficePreview(filePath)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  const openExternal = () => window.api.openWithSystem(filePath);

  if (loading) {
    return <div className="empty-state">正在按需解析 Office 文档...</div>;
  }

  if (!data || data.kind === 'unsupported' || data.error) {
    return (
      <div className="empty-state">
        <div>{data?.error || '无法预览该 Office 文件'}</div>
        <button className="toolbar-btn primary" onClick={openExternal}>
          <ExternalLink size={13} /> 用系统软件打开 (Office / WPS)
        </button>
      </div>
    );
  }

  // Word (.docx)
  if (data.kind === 'docx') {
    return (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, background: '#f0f2f5' }}>
        <div className="diff-toolbar">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#1d4ed8', fontWeight: 500 }}>
            <FileText size={13} /> Word 文档预览（只读）
          </span>
          <button className="toolbar-btn outlined" style={{ height: 22 }} onClick={openExternal}>
            <ExternalLink size={12} /> 用系统软件打开
          </button>
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: '20px 24px', userSelect: 'text' }}>
          <div
            className="md-preview"
            style={{
              maxWidth: 880,
              margin: '0 auto',
              borderRadius: 6,
              border: '1px solid var(--border-color)',
              boxShadow: '0 2px 10px rgba(0,0,0,0.05)',
              height: 'auto',
              overflow: 'visible',
            }}
            dangerouslySetInnerHTML={{ __html: data.html || '' }}
          />
        </div>
      </div>
    );
  }

  // Excel (.xlsx / .xls)
  if (data.kind === 'excel') {
    const sheets = data.sheets || [];
    const current = sheets[activeSheet] || sheets[0];
    const maxCols = current
      ? current.rows.reduce((acc, r) => Math.max(acc, r.length), 0)
      : 0;

    return (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, background: '#fff' }}>
        <div className="diff-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, overflowX: 'auto' }}>
            <FileSpreadsheet size={13} color="#067d17" />
            {sheets.map((s, idx) => (
              <button
                key={s.name}
                className={`toolbar-btn ${idx === activeSheet ? 'active' : 'outlined'}`}
                style={{ height: 21, padding: '0 8px', fontSize: 11.5 }}
                onClick={() => setActiveSheet(idx)}
              >
                {s.name}
              </button>
            ))}
            {current?.truncated && (
              <span style={{ fontSize: 11, color: '#b45309' }}>（已截断显示前 1000 行）</span>
            )}
          </div>
          <button className="toolbar-btn outlined" style={{ height: 22 }} onClick={openExternal}>
            <ExternalLink size={12} /> 用系统软件打开
          </button>
        </div>

        <div style={{ flex: 1, overflow: 'auto', userSelect: 'text' }}>
          {!current || current.rows.length === 0 ? (
            <div className="empty-state">该工作表为空</div>
          ) : (
            <table
              style={{
                borderCollapse: 'collapse',
                fontSize: 12,
                fontFamily: 'var(--font-ui)',
                minWidth: '100%',
              }}
            >
              <thead>
                <tr>
                  <th
                    style={{
                      position: 'sticky',
                      top: 0,
                      left: 0,
                      zIndex: 2,
                      background: '#f1f5f9',
                      border: '1px solid #dcdfe4',
                      padding: '4px 8px',
                      color: '#64748b',
                      width: 40,
                    }}
                  >
                    #
                  </th>
                  {Array.from({ length: maxCols }).map((_, ci) => (
                    <th
                      key={ci}
                      style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 1,
                        background: '#f1f5f9',
                        border: '1px solid #dcdfe4',
                        padding: '4px 8px',
                        color: '#475569',
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {excelColName(ci)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {current.rows.map((row, ri) => (
                  <tr key={ri} style={{ background: ri === 0 ? '#f8fafc' : '#fff' }}>
                    <td
                      style={{
                        background: '#f8fafc',
                        border: '1px solid #e5e7eb',
                        padding: '3px 6px',
                        color: '#94a3b8',
                        textAlign: 'right',
                        fontSize: 11,
                      }}
                    >
                      {ri + 1}
                    </td>
                    {Array.from({ length: maxCols }).map((_, ci) => (
                      <td
                        key={ci}
                        style={{
                          border: '1px solid #e5e7eb',
                          padding: '4px 8px',
                          whiteSpace: 'pre-wrap',
                          maxWidth: 320,
                          fontWeight: ri === 0 ? 600 : 400,
                        }}
                      >
                        {row[ci] ?? ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  }

  // PowerPoint (.pptx)
  const slides = data.slides || [];
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, background: '#f0f2f5' }}>
      <div className="diff-toolbar">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#c2410c', fontWeight: 500 }}>
          <Presentation size={13} /> PowerPoint 幻灯片大纲预览（共 {slides.length} 页）
        </span>
        <button className="toolbar-btn outlined" style={{ height: 22 }} onClick={openExternal}>
          <ExternalLink size={12} /> 用系统软件打开
        </button>
      </div>
      <div
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '16px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          userSelect: 'text',
        }}
      >
        {slides.length === 0 ? (
          <div className="empty-state">未提取到幻灯片文本内容</div>
        ) : (
          slides.map((s) => (
            <div
              key={s.index}
              style={{
                maxWidth: 840,
                width: '100%',
                margin: '0 auto',
                background: '#fff',
                border: '1px solid var(--border-color)',
                borderRadius: 6,
                boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  padding: '5px 12px',
                  background: '#fafbfc',
                  borderBottom: '1px solid var(--border-light)',
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: '#c2410c',
                }}
              >
                Slide {s.index}
              </div>
              <div style={{ padding: '12px 16px', lineHeight: 1.65 }}>
                {s.texts.length === 0 ? (
                  <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>（此页无文本，可能仅含图片/图表）</div>
                ) : (
                  s.texts.map((t, i) => (
                    <div
                      key={i}
                      style={{
                        fontSize: i === 0 ? 15 : 13,
                        fontWeight: i === 0 ? 600 : 400,
                        marginBottom: i === 0 ? 8 : 4,
                        color: i === 0 ? '#111827' : '#374151',
                      }}
                    >
                      {t}
                    </div>
                  ))
                )}
                {s.notes && (
                  <div
                    style={{
                      marginTop: 10,
                      paddingTop: 8,
                      borderTop: '1px dashed var(--border-color)',
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    <b>备注：</b>
                    {s.notes}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
