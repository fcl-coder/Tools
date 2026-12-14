import { getWorkingDiff, runGit } from './gitService';

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  language: 'zh' | 'en';
}

export async function generateWithAi(
  config: AiConfig,
  repoPath: string,
  files: string[],
  mode: 'commit' | 'summary'
): Promise<{ ok: boolean; content?: string; error?: string }> {
  const baseUrl = (config.baseUrl || '').trim().replace(/\/+$/, '');
  const model = (config.model || '').trim();
  const apiKey = (config.apiKey || '').trim();

  if (!baseUrl || !model) {
    return { ok: false, error: '请先在右上角「AI 设置」中配置 API 地址和模型名称' };
  }

  // Gather compact diff of selected files (max ~12KB for speed & token efficiency)
  const MAX_DIFF_CHARS = 12000;
  let diffBundle = '';

  if (files.length > 0) {
    for (const f of files.slice(0, 25)) {
      if (diffBundle.length >= MAX_DIFF_CHARS) break;
      const d = await getWorkingDiff(repoPath, f, false);
      if (d && d.trim()) {
        diffBundle += `\n### File: ${f}\n${d.slice(0, 3000)}\n`;
      }
    }
  } else {
    const res = await runGit(repoPath, ['diff', 'HEAD', '--stat'], { logToConsole: false });
    const full = await runGit(repoPath, ['diff', 'HEAD', '--unified=2'], { logToConsole: false });
    diffBundle = `${res.stdout}\n${full.stdout}`;
  }

  diffBundle = diffBundle.trim().slice(0, MAX_DIFF_CHARS);
  if (!diffBundle) {
    return { ok: false, error: '没有可分析的代码差异（请先勾选有改动的文件）' };
  }

  const isZh = config.language !== 'en';
  const systemPrompt =
    mode === 'commit'
      ? isZh
        ? '你是资深研发工程师。请根据提供的 Git Diff 生成一条简洁、专业、符合 Conventional Commits 规范的中文提交信息（格式如 feature: ... / bugfix: ... / refactor: ... / docs: ...）。只输出提交信息本身，不要加引号、代码块或多余解释。'
        : 'You are a senior software engineer. Generate a concise, clear Conventional Commit message (e.g., feat: ..., fix: ..., refactor: ..., docs: ...) based on the provided git diff. Output ONLY the commit message without quotes or markdown fences.'
      : isZh
      ? '你是资深技术架构师。请根据提供的 Git Diff 生成一份清晰、结构化的中文变更摘要（适合直接粘贴到 GitLab/GitHub Merge Request 描述中），包含：1. 变更背景/目标；2. 核心改动点（按模块或文件归纳）；3. 风险与验证建议。使用简洁的 Markdown 列表。'
      : 'You are a senior software architect. Generate a clear, structured Markdown Merge Request summary from the provided git diff with: 1) Summary, 2) Key Changes, 3) Verification / Risks.';

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Git Diff:\n${diffBundle}` },
        ],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { ok: false, error: `AI 接口返回 ${resp.status}: ${errText.slice(0, 200)}` };
    }

    const json = (await resp.json()) as any;
    const text: string = json?.choices?.[0]?.message?.content?.trim() || '';
    if (!text) {
      return { ok: false, error: 'AI 未返回有效内容，请检查模型名称与接口兼容性' };
    }
    return { ok: true, content: text };
  } catch (err: any) {
    return { ok: false, error: `请求 AI 接口失败: ${err?.message || String(err)}` };
  }
}
