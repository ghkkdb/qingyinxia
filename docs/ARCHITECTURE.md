# 轻音匣 · 系统架构（ARCHITECTURE）

> 技术栈：`Chrome / Edge MV3 Extension (Vanilla ES Modules)` · 本文档记录稳定的分层边界、数据流、永久不变量与自动化门禁入口；设计原因与权衡历史见 [DECISIONS.md](DECISIONS.md)。

## 1. 模块分层与职责边界

| 模块 / 文件 | 职责边界 | 禁止跨界行为 |
|---|---|---|
| **后台调度层**<br>`background.js` | Service Worker 消息路由、播放指令串行队列、Offscreen 生命周期管理、睡眠/空闲定时（`alarms`）、快捷键（`commands`）与 DNR 规则初始化 | 不直接持有 DOM 或 `<audio>` 实例；不跳过串行队列并发改状态 |
| **后台播放层**<br>`player.html`、`player.js` | Offscreen 文档内承载 `<audio>`、音轨 URL 容错切换、`MediaSession` 系统媒体控制与状态检查点上报 | 不直接读写 `storage.local` 曲库；不私自决定跨曲目切歌策略 |
| **领域与数据层**<br>`library.js`、`playlist.js`、`playback-modes.js`、`playback-policy.js`、`shuffle.js`、`bilibili.js` | 链接解析校验、曲库/歌单串行持久化、切歌与熔断/刷新策略、不重复轮次洗牌算法、B 站公开元数据与 DASH 音轨解析 | 不依赖 Popup/Options DOM；不引入全局状态污染 |
| **交互视图层**<br>`popup.*`、`options.*`、`theme-init.js`、`appearance.js`、`theme.css`、`extension-api.js` | 轻量弹窗控制器、歌单管理首页、无闪白浅/深主题切换与消息封装 | 不直接操作 Offscreen 或发 B 站请求，所有变更经 `extension-api.js` 发给后台 |
| **验证与发布层**<br>`tests/*.test.mjs`、`scripts/profile-playback.cjs`、`scripts/package-release.mjs`、`.agents/scripts/check_repo_health.mjs` | 零依赖 `node:test` 纯逻辑单测、无头浏览器长时播放内存/回收压测、白名单打包验包与零依赖仓检门禁 | 严禁读写用户正式浏览器配置目录或将非运行时文件打入商店包 |

## 2. 核心数据流与存储边界

- **持久数据（`chrome.storage.local`）**：`musicLibrary`（用户曲目、自定义歌单、激活歌单 ID、排序与预设改名）、`volume`、`mode`、`quality`、`theme`。
- **会话状态（`chrome.storage.session`）**：`playback`（含 `phase`、`track`、`currentTime`、`duration`、`advancing`、`sampledAt`）、`playbackMeta`（启动来源与连续错误计数）、`biliCidCache`（有界 B 站 `bvid:page -> cid` 缓存）、`failedTrackUrls`（本次会话加载失败曲目轻标注）、`idleReleaseAt`、`sleepUntil`、`sleepAfterTrack`、`shuffleQueue`。
- **请求链路**：`UI` → `request()`（`extension-api.js`）→ `background.js`（串行调度）→ `player.js`（Offscreen）→ `checkpoint` 写入 `session` → `UI` 通过 `storage.onChanged` 与低频估算同步进度。

## 3. 必须守住的永久不变量

1. **按需生灭与零空闲常驻**：没有实际播放需求时不得保留 Offscreen 文档；播放进度与断点依赖 `session` 检查点衔接，停止或空闲释放后可无缝续播。
2. **单一数据源（SSOT）**：模式/音质/定时常量集中在 `playback-modes.js`，链接规范化集中在 `playlist.js`，曲库写入集中在 `library.js`。
3. **竞态防护**：播放切换通过 `background.js` 的 `playbackCommand` 队列 + `player.js` 的 `AbortController` + `sampledAt` 单调时间守卫避免乱序覆盖。
4. **最小权限与请求隔离**：DNR `Referer` 规则仅作用于扩展自身发起的 B 站白名单域请求，API 请求使用 `credentials: 'omit'`；`https://b23.tv/*` 仅用于展开用户主动粘贴的 B 站短链；读取当前标签页链接仅通过按需 `activeTab` 权限，零全局 Content Script 注入。
5. **存储向后兼容**：读取曲库与会话状态时对缺失字段与旧键（如历史 `userTracks`）提供安全默认值。

## 4. 自动化门禁与验证命令

- **仓检门禁**：`node .agents/scripts/check_repo_health.mjs --root . --strict`（脚本位于 [check_repo_health.mjs](../.agents/scripts/check_repo_health.mjs)）
- **脚本语法与单测**：校验核心 `.js` 模块语法并在存在 `tests/` 时运行 `node --test`
- **长时内存与释放压测**：`node scripts/profile-playback.cjs 2`（完整长时基准传 `30`，详见 [RUNBOOK.md](RUNBOOK.md)）
- **产品范围**：见 [SPEC.md](SPEC.md)
