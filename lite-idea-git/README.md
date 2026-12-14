# LiteIDEA Git

轻量级、零编译、低内存的 IntelliJ IDEA 风格多项目工程查看器、代码/Markdown 编辑器与 Git 管理桌面软件（Electron）。

## 核心特性

- **多项目父文件夹支持**：选择一个包含多个子项目的大文件夹，自动扫描子目录中的全部 Git 仓库（跳过 `node_modules` / `target` / `dist` 等重型目录），不做任何编译或语言服务器索引，内存占用极低。
- **轻量代码与 Markdown 编辑/预览**：基于 CodeMirror 6，支持 JS/TS/Java/Python/Go/Rust/C++/HTML/CSS/JSON/YAML/XML/SQL/Markdown 语法高亮、`Ctrl+S` 保存、`Ctrl+F` 搜索，以及 `.md` 文件分屏实时预览。
- **1:1 复刻 IntelliJ IDEA Git 面板**：
  - **Log**：左侧 `HEAD / Local / Remote` 分支文件夹树（支持按 `/` 自动折叠、搜索、右键 Checkout / 新建分支 / Merge / 删除）；中间彩色提交图（Commit Graph）+ `Text or hash`、`Branch`、`User (me)`、`Date`、`Paths` 筛选；右侧改动文件列表 + Commit 详情 + 点击文件查看 Diff。
  - **Local Changes**：勾选提交、Amend、Commit & Push、Rollback 撤销、一键 Shelve 到 Stash、实时 Diff 预览。
  - **Shelf**：管理 Git Stash 列表，预览改动文件与 Diff，支持 Apply / Pop / Drop。
  - **Console**：实时记录并展示所有 Git 命令及执行输出。

## 快速运行

- **直接启动**：双击 `启动LiteIDEA.bat`，或在终端执行 `npm start`
- **开发模式**：`npm run dev`
- **打包为 Windows `.exe`**：双击 `打包Windows_EXE.bat`，或执行 `npm run build:win`（产物生成在 `release/` 目录）
