# 浮窗翻译 (Float Translator)

一款轻量、大小可调的 Windows 桌面悬浮窗中英实时互译工具，支持 **本地离线翻译 + 免费接口兜底 + 自定义大模型 API**，内置 **全局划词翻译** 与 **PaddleOCR v4 离线截图 OCR 翻译**。

## 核心特性
- **实时中英互译**：输入自动识别语种，停顿 320ms 自动翻译，支持一键反向校验。
- **自适应可调悬浮窗**：四边/四角自由缩放，宽度超过 560px 自动切换左右分栏；自动记住位置与尺寸，支持始终置顶与失焦半透明。
- **三层翻译引擎**：
  - **本地离线（Opus-MT）**：支持内置国内镜像一键缓存，断网可用。
  - **免费在线接口**：MyMemory / Google 免费接口自动降级兜底，免 API Key。
  - **自定义大模型 API**：兼容 OpenAI 接口（DeepSeek、Gemini、Groq、本地 Ollama），支持自定义翻译语气风格。
- **全局划词翻译 (`Alt + D`)**：任意软件选中文本按快捷键即译，不覆盖原有剪贴板。
- **离线截图 OCR 翻译 (`Alt + X`)**：全屏框选截图，基于 PaddleOCR v4 ONNX 本地高精度识别（对网页 12–14px 小字同样准确），Windows 原生 OCR 兜底。

## 快捷键
| 快捷键 | 功能 |
| :--- | :--- |
| `Alt + T` | 呼出 / 隐藏悬浮窗 |
| `Alt + D` | 划词翻译（抓取当前选中文字） |
| `Alt + X` | 截图框选 OCR 翻译 |
| `Ctrl + Enter` | 复制译文并隐藏悬浮窗 |
| `Esc` | 隐藏悬浮窗 / 取消截图 |

## 安装与运行
```bash
npm install
npm start
```
> 若国内下载 Electron 较慢，已在 `.npmrc` 配置 `npmmirror` 镜像，或可手动设置环境变量 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`。
