# LiteIDEA Pro

**AI 时代的轻量级多仓库 Git 总控台与工程交付工作台**（商用版，基于 `lite-idea-git` 演进）。

定位：专为使用 Claude Code / Codex / Antigravity 等 AI 编程工具或管理多微服务仓库的开发者打造——**零编译、极低内存、1:1 IntelliJ IDEA 风格 Git 体验**，一站式完成多仓管理、代码审查、架构图/Office 交付物查看与终端运行。

## 已具备基础能力（继承自 LiteIDEA Git）

- 多项目父目录自动扫描、自定义拖拽排序、工作区隐藏/恢复、完整会话状态记忆
- 1:1 IDEA 风格 Git 面板（Branch 文件夹树 + 领先/落后角标 + 后台静默 Auto-Fetch + 彩色 Commit Graph + 紧凑目录树 Local Changes + Shelf + Console + Smart Checkout + Commit 右键 Cherry-Pick/Revert/Reset + GitLab/GitHub 一键 Create MR）
- 轻量代码/Markdown 编辑与可拖动分屏预览 + 按需懒加载 Mermaid 流程图大图缩放 + 按需懒加载 Word/Excel/PPT 预览
- 毫秒级 `git ls-files` 模糊文件名搜索 + `git grep` 全局内容搜索（支持自定义文件类型过滤）
- 内置 UTF-8 PowerShell 终端（`Ctrl+J` 呼出、自动优先 Git Bash、Tab 补全、实时目录同步）
- Light / Dark 双主题 & 独立桌面图标

## Pro 商用版升级路线图

- [x] **Phase 1：多仓库聚合总控台 & 批量操作**（一屏总览全部仓库的分支、改动数、领先/落后状态，支持勾选多仓一键 `Fetch / Pull / Push / 批量切分支`）
- [x] **Phase 2：可视化三方合并冲突解决器（3-Way Merge）**（左侧 Ours / 右侧 Theirs / 中间 Result，一键采纳左/右/双向保留并自动 `git add`）
- [x] **Phase 3：AI 智能提交与变更摘要助手（BYOK）**（接入用户自带 DeepSeek / OpenAI / Claude / Gemini / Ollama Key，一键基于 Diff 生成规范 Commit Message 与 MR 描述）
- [x] **Phase 4：大仓库虚拟滚动 & 商用交付打包**（万级提交丝滑滚动、独立 Windows 便携版/安装版 `.exe`）
