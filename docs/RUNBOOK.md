# 轻音匣 · 运行、发布与换机手册（RUNBOOK）

> 技术栈：`Chrome / Edge MV3 Extension (Vanilla ES Modules)` · 环境变量契约见 [`.env.example`](../.env.example)，架构不变量见 [ARCHITECTURE.md](ARCHITECTURE.md)，版本摘要见 [CHANGELOG.md](CHANGELOG.md)。

## 1. 本地加载与开发验证

1. **在浏览器加载未打包扩展**：
   - 打开 Edge（`edge://extensions/`）或 Chrome（`chrome://extensions/`），开启「开发人员模式」。
   - 点击「加载解压缩的扩展」，选择仓库根目录。
2. **执行仓库健康门禁**：
   ```bash
   node .agents/scripts/check_repo_health.mjs --root . --strict
   ```
3. **执行模块语法与单元测试**（存在 `tests/` 时）：
   ```bash
   node --test
   ```
4. **执行无头浏览器播放与内存回收压测**（Windows，支持通过 `MUSIC_PROFILE_CHROME` 指定 Chrome/Edge 路径）：
   ```bash
   node scripts/profile-playback.cjs 2
   ```
   - 完整长时 soak 基准传 `30`（30 分钟），重点核对：`idle` 与 `stop-33s` 均无残留 `player.html` 目标，连续切歌后 `privateMiB` 稳定不持续爬升。

## 2. 发布与制品归档基线

- **分支与标签**：确认工作区干净后发版，统一在 `manifest.json` 递增版本号，整理 [CHANGELOG.md](CHANGELOG.md) 后打不可变 Git Tag（例如 `git tag -a v0.9.0 -m "Release v0.9.0"`）。
- **扩展上传包白名单与一键打包**：运行零依赖打包脚本自动按白名单生成 zip 与 SHA-256 校验和：
  ```bash
  # 先预览将打入商店包的运行时文件清单
  node scripts/package-release.mjs --dry-run

  # 正式打包至 release/v<version>/qingyinxia-<version>.zip 及 .sha256
  node scripts/package-release.mjs
  ```
  - 仅包含 `manifest.json`、`icons/` 与根目录运行时 `*.js`、`*.html`、`*.css`；
  - **严禁打入**：`.agents/`、`.github/`、`docs/`、`scripts/`、`tests/`、`release/`、`outputs/`、`logs/`、`AGENTS.md`、`.gitignore`、`.editorconfig`、`.env*`。
- **四权分立**：源码与 Tag 留 Git；商店包 zip、宣传图与审核材料归档在外部 Releases/本地 `release/`（已被 `.gitignore` 忽略），不提交大体积二进制包到源码仓。

## 3. 换机恢复清单

1. 克隆仓库，按需复制 `.env.example` 为 `.env` 配置本机浏览器可执行路径。
2. 在用户全局目录恢复个人通用专家技能（与本仓 `.agents/skills/qingyinxia-*` 互不冲突）。
3. 运行仓检门禁与 2 分钟快速压测，确认退出码均为 `0`。

## 4. 常见故障排查

- **B 站音轨加载失败 / HTTP 403**：优先检查 `manifest.json` 的 `host_permissions` 是否覆盖最新媒体域，以及 `bilibili.js` 的 `configureMediaRequests()` 会话规则是否正常注册。
- **压测脚本找不到浏览器**：检查 Chrome 默认安装路径，或通过环境变量 `MUSIC_PROFILE_CHROME` 显式指向本地 `chrome.exe` / `msedge.exe`。
- **扩展更新后旧后台状态残留**：在扩展管理页点击刷新扩展，触发 `chrome.storage.session` 与 Offscreen 重置后再验证。
