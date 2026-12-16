const path = require('path');

const OFFLINE_MODELS = {
  'zh-en': 'Xenova/opus-mt-zh-en',
  'en-zh': 'Xenova/opus-mt-en-zh',
};

class TranslatorEngine {
  constructor(cacheDir) {
    this.cacheDir = cacheDir;
    this.pipelines = {};
    this.loadingPromises = {};
    this.modelStatus = {
      'zh-en': { state: 'idle', progress: 0, message: '未加载' },
      'en-zh': { state: 'idle', progress: 0, message: '未加载' },
    };
    this.transformersModule = null;
    this.googleBlocked = false;
  }

  detectDirection(text, forcedDirection = 'auto') {
    if (forcedDirection === 'zh-en' || forcedDirection === 'en-zh') {
      return forcedDirection;
    }
    const zhChars = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const enChars = (text.match(/[a-zA-Z]/g) || []).length;
    if (zhChars === 0 && enChars === 0) {
      return 'zh-en';
    }
    return zhChars >= enChars * 0.25 ? 'zh-en' : 'en-zh';
  }

  getOfflineStatus() {
    return this.modelStatus;
  }

  async _getTransformers(useMirror = true) {
    if (!this.transformersModule) {
      this.transformersModule = await import('@huggingface/transformers');
    }
    const { env } = this.transformersModule;
    env.cacheDir = this.cacheDir;
    env.allowLocalModels = true;
    env.allowRemoteModels = true;
    env.remoteHost = useMirror ? 'https://hf-mirror.com' : 'https://huggingface.co';
    return this.transformersModule;
  }

  async ensureOfflineModel(direction, { useMirror = true, onProgress } = {}) {
    if (this.pipelines[direction]) {
      return this.pipelines[direction];
    }
    if (this.loadingPromises[direction]) {
      return this.loadingPromises[direction];
    }

    const modelId = OFFLINE_MODELS[direction];
    const notify = (patch) => {
      this.modelStatus[direction] = { ...this.modelStatus[direction], ...patch };
      if (onProgress) {
        onProgress({ direction, ...this.modelStatus[direction] });
      }
    };

    notify({ state: 'loading', progress: 5, message: `正在加载离线模型 (${modelId})...` });

    this.loadingPromises[direction] = (async () => {
      try {
        const { pipeline } = await this._getTransformers(useMirror);
        const translator = await pipeline('translation', modelId, {
          dtype: 'q8',
          progress_callback: (info) => {
            if (!info) return;
            if (info.status === 'progress' && typeof info.progress === 'number') {
              notify({
                state: 'loading',
                progress: Math.min(99, Math.round(info.progress)),
                message: `下载模型文件 ${info.file || ''} (${Math.round(info.progress)}%)`,
              });
            } else if (info.status === 'initiate') {
              notify({
                state: 'loading',
                message: `准备文件 ${info.file || ''}...`,
              });
            } else if (info.status === 'ready') {
              notify({ state: 'ready', progress: 100, message: '离线就绪' });
            }
          },
        });
        this.pipelines[direction] = translator;
        notify({ state: 'ready', progress: 100, message: '离线就绪' });
        return translator;
      } catch (err) {
        notify({ state: 'error', progress: 0, message: `加载失败: ${err.message}` });
        throw err;
      } finally {
        delete this.loadingPromises[direction];
      }
    })();

    return this.loadingPromises[direction];
  }

  async translateOffline(text, direction, config, onProgress) {
    const translator = await this.ensureOfflineModel(direction, {
      useMirror: config.useHfMirror !== false,
      onProgress,
    });
    // Split by newlines so paragraph formatting is preserved
    const lines = text.split('\n');
    const results = [];
    for (const line of lines) {
      if (!line.trim()) {
        results.push('');
        continue;
      }
      const out = await translator(line, { max_new_tokens: 512 });
      results.push(out?.[0]?.translation_text || '');
    }
    return {
      text: results.join('\n'),
      engine: 'offline',
      engineLabel: '本地离线 (Opus-MT)',
      direction,
    };
  }

  async translateFreeApi(text, direction) {
    const sl = direction === 'zh-en' ? 'zh-CN' : 'en';
    const tl = direction === 'zh-en' ? 'en' : 'zh-CN';

    // 1. Try Google Translate free endpoint first (skip if previously unreachable in this session)
    if (!this.googleBlocked) {
      try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(2200) });
        if (resp.ok) {
          const data = await resp.json();
          if (Array.isArray(data?.[0])) {
            const translated = data[0].map((seg) => seg[0] || '').join('');
            if (translated) {
              return {
                text: translated,
                engine: 'free-google',
                engineLabel: '免费接口 (Google)',
                direction,
              };
            }
          }
        }
      } catch (_) {
        this.googleBlocked = true;
      }
    }

    // 2. Fallback to MyMemory free API (works reliably in mainland China without proxy)
    const langpair = direction === 'zh-en' ? 'zh-CN|en' : 'en|zh-CN';
    const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(langpair)}`;
    const mmResp = await fetch(mmUrl, { signal: AbortSignal.timeout(8000) });
    if (!mmResp.ok) {
      throw new Error(`免费翻译接口请求失败 (${mmResp.status})`);
    }
    const mmData = await mmResp.json();
    const translated = mmData?.responseData?.translatedText;
    if (!translated) {
      throw new Error('免费翻译接口未返回有效译文');
    }
    return {
      text: translated,
      engine: 'free-mymemory',
      engineLabel: '免费接口 (MyMemory)',
      direction,
    };
  }

  async translateLlm(text, direction, config) {
    const baseUrl = (config.llmBaseUrl || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
    const apiKey = config.llmApiKey || '';
    const model = config.llmModel || 'deepseek-chat';
    const tone = config.llmTone || '自然流畅';

    if (!apiKey && !baseUrl.includes('localhost') && !baseUrl.includes('127.0.0.1')) {
      throw new Error('请先在设置中填写大模型 API Key（本地 Ollama 除外）');
    }

    const targetLang = direction === 'zh-en' ? '英文' : '中文';
    const systemPrompt = `你是一个专业的中英互译助手。请将用户输入翻译成${targetLang}，风格要求：${tone}。只输出译文本身，不要添加任何解释、前缀或引号。`;

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: text },
        ],
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`大模型 API 请求失败 (${resp.status}): ${errText.slice(0, 120)}`);
    }

    const data = await resp.json();
    const translated = data?.choices?.[0]?.message?.content?.trim();
    if (!translated) {
      throw new Error('大模型未返回有效译文');
    }

    return {
      text: translated,
      engine: 'llm',
      engineLabel: `大模型 (${model})`,
      direction,
    };
  }

  async translate(text, options = {}, onProgress) {
    const trimmed = (text || '').trim();
    if (!trimmed) {
      return { text: '', engine: 'none', engineLabel: '', direction: 'zh-en' };
    }

    const config = options.config || {};
    const mode = config.engineMode || 'offline-first';
    const direction = this.detectDirection(trimmed, options.forcedDirection || 'auto');

    if (mode === 'offline-only') {
      return this.translateOffline(trimmed, direction, config, onProgress);
    }

    if (mode === 'free-api') {
      return this.translateFreeApi(trimmed, direction);
    }

    if (mode === 'llm') {
      return this.translateLlm(trimmed, direction, config);
    }

    // Default: offline-first (if offline model is ready, use it immediately; otherwise try free API as fast fallback while user can download offline models)
    if (this.pipelines[direction]) {
      try {
        return await this.translateOffline(trimmed, direction, config, onProgress);
      } catch (_) {
        // Fallback below
      }
    }

    // Try free API first if offline model isn't loaded yet, or try offline if network fails
    try {
      const res = await this.translateFreeApi(trimmed, direction);
      return {
        ...res,
        engineLabel: `${res.engineLabel} · 离线未预热`,
      };
    } catch (apiErr) {
      // Network unavailable -> try loading/running offline model from cache
      try {
        return await this.translateOffline(trimmed, direction, config, onProgress);
      } catch (offlineErr) {
        throw new Error(`离线与在线均失败：${offlineErr.message} / ${apiErr.message}`);
      }
    }
  }
}

module.exports = { TranslatorEngine, OFFLINE_MODELS };
