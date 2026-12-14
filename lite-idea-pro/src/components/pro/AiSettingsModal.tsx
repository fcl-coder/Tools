import React, { useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { AiConfig } from '../../types/ipc';

export const AI_CONFIG_KEY = 'lite-idea-pro:aiConfig';

export function loadAiConfig(): AiConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (raw) return JSON.parse(raw) as AiConfig;
  } catch {
    // ignore
  }
  return {
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    language: 'zh',
  };
}

export function saveAiConfig(cfg: AiConfig) {
  localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(cfg));
}

const PRESETS = [
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { name: 'Ollama 本地', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5-coder:7b' },
];

interface AiSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: (cfg: AiConfig) => void;
}

export const AiSettingsModal: React.FC<AiSettingsModalProps> = ({ open, onClose, onSaved }) => {
  const [cfg, setCfg] = useState<AiConfig>(() => loadAiConfig());

  if (!open) return null;

  const handleSave = () => {
    saveAiConfig(cfg);
    onSaved(cfg);
    onClose();
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9994,
        background: 'rgba(15, 23, 42, 0.35)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: 480,
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-color)',
          borderRadius: 8,
          boxShadow: '0 16px 48px rgba(0,0,0,0.24)',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            height: 38,
            padding: '0 14px',
            background: 'var(--bg-toolbar)',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700 }}>
            <Sparkles size={14} color="#8b5cf6" />
            <span>AI 助手配置（BYOK · 自带 API Key）</span>
          </div>
          <button className="tab-close-btn" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11.5, color: 'var(--text-secondary)', alignSelf: 'center' }}>快捷预设：</span>
            {PRESETS.map((p) => (
              <button
                key={p.name}
                className="toolbar-btn outlined"
                style={{ height: 23, fontSize: 11.5 }}
                onClick={() => setCfg((c) => ({ ...c, baseUrl: p.baseUrl, model: p.model }))}
              >
                {p.name}
              </button>
            ))}
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            <span>OpenAI 兼容 API Base URL</span>
            <input
              className="idea-input"
              style={{ height: 28 }}
              value={cfg.baseUrl}
              onChange={(e) => setCfg({ ...cfg, baseUrl: e.target.value })}
              placeholder="https://api.deepseek.com/v1"
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            <span>API Key（仅保存在本机，不上传任何第三方服务器）</span>
            <input
              className="idea-input"
              type="password"
              style={{ height: 28 }}
              value={cfg.apiKey}
              onChange={(e) => setCfg({ ...cfg, apiKey: e.target.value })}
              placeholder="sk-...（Ollama 本地模型可留空）"
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span>模型名称</span>
              <input
                className="idea-input"
                style={{ height: 28 }}
                value={cfg.model}
                onChange={(e) => setCfg({ ...cfg, model: e.target.value })}
                placeholder="deepseek-chat"
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span>生成语言</span>
              <select
                className="repo-select"
                style={{ height: 28 }}
                value={cfg.language}
                onChange={(e) => setCfg({ ...cfg, language: e.target.value as 'zh' | 'en' })}
              >
                <option value="zh">中文</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button className="toolbar-btn outlined" onClick={onClose}>
              取消
            </button>
            <button className="toolbar-btn primary" onClick={handleSave}>
              保存配置
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
