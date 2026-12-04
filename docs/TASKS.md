# 轻音匣 · 任务看板（TASKS）

> 维护规则：**当前焦点始终限 3 项以内**，每项必须附带可机器或实测验收的完成标准；完成后打勾并按需记入 [CHANGELOG.md](CHANGELOG.md)。重要架构权衡同步写入 [DECISIONS.md](DECISIONS.md)。

## 当前焦点（限 3 项）

- `<当前版本 v0.8.2 已完成收口打包与推送，待真实使用或商店反馈后启动下一迭代>`

## 短期队列

- 视需要补跑一次 `node scripts/profile-playback.cjs 30` 作为 `0.8.2` 长时内存基准归档。

## 远期规划（Icebox）

- 观察 Edge/Chrome 商店用户反馈后，按需评估更多公开无登录音频源适配（坚持零全局 Content Script 红线）。

## 已完成归档

- [x] **v0.8.2 发布收口与 GitHub 开源初始化（2026-12-04）**：初始化 Git 仓库并推送至 `ghkkdb/qingyinxia`（含 `outputs/如歌如梦-B站合集.json`），编写 `README.md`，首页新增 GitHub 仓库访问入口，升级版本号至 `0.8.2` 并按白名单打出发布 zip 与 `.sha256` 校验和，打不可变 Tag `v0.8.2`。

- [x] **UI 精修与版本对齐（2026-12-04）**：同步 `manifest.json` 版本至线上 `0.8.1`（不打包）；按 `ui-ux-pro-max` 修复弹窗「一键收录当前页」挤压裁切与可视区偏窄，重构首页表格操作列（合并来源链接、幽灵次操作、等宽「播放 / 播放中」强制单行零折行），并经无头 Chrome 真实截图核验。
- [x] **弹窗全键盘快捷控播（2026-12-04）**：在 `popup.js` 支持 `Space` 播放/暂停、`←/→` 快退/快进 5 秒、`↑/↓` 调音量、`M` 静音与 `/` 筛选，聚焦输入控件或按钮时自动避让。
- [x] **首页多选批量管理与一键排序（2026-12-04）**：`library.js` 新增原子 `addUrlsToPlaylist`、`removeTracks` 与 `sortPlaylist`；首页新增渐进式批量操作条（全选/半选、批量加入歌单、批量移出/删除）与曲名升/降序、反转一键排序。
- [x] **B 站链接容错扩展（2026-12-04）**：支持 `b23.tv` 短链自动展开（`HEAD` + `GET` 回退）、B 站公开合集 / 列表 / 收藏夹链接识别与一键导入（上限 200 首防过载），以及番剧链接精准错误提示。
- [x] **P2 · 睡眠定时「播完当前曲目后停止」+ 弹窗快速筛选与当前曲目定位（2026-12-04）**：新增 `end-of-track` 定时（兼容单曲循环拦截释放）；弹窗新增折叠式筛选框（`/` 唤出、`Esc` 关闭）与开窗/点击曲名自动滚动定位。
- [x] **P2 · 首页直接点播、整库备份恢复与更顺手的排序（2026-12-04）**：首页支持行内点播、置顶与原生拖拽排序、整库备份导出与安全合并恢复（自动识别单歌单数组与整库备份）、失效曲目轻标注，并接入工具栏动态 Tooltip。
- [x] **P2 · 主题跟随系统、可选上下曲快捷键与白名单发版脚本（2026-12-04）**：`theme-init.js` 与 `appearance.js` 支持浅色/深色/跟随系统三态无闪白切换；`manifest.json` 与 `background.js` 补全无冲突上下曲命令；新增零依赖白名单打包脚本 `scripts/package-release.mjs` 与单测。
- [x] **P1 · 大歌单 DOM 渲染瘦身与事件委托（2026-12-04）**：`library.js` 提速 `trackSource`；`popup.*` 解耦 `storage.onChanged`（切换模式零重建 DOM）、事件委托、`content-visibility: auto` 并缓存标题宽度消除强制回流；`options.*` 改为单监听事件委托、搜索防抖、合并 `storage.onChanged` 同步与重绘焦点保持。
- [x] **P1 · B 站 `cid` 缓存与批量导入合并写库（2026-12-04）**：`bilibili.js` 新增有界 `biliCidCache`（LRU 500 条 + 失效自愈重试）；`background.js` 批量导入并发限速 4、`options.js` 自带标题条目合并大批次写入，实测导入 471 首合集耗时 585ms。
- [x] **P2 · `activeTab` 当前页一键收歌 + B 站多 P / 纯 BV 号导入（2026-12-04）**：接入最小按需权限 `activeTab` 在弹窗提供「＋ 收录当前页」（非媒体页自动隐藏）；`playlist.js` 支持纯 `BV` 号及 `?p=N`；弹窗与首页支持 B 站多 P 视频一键导入全部分集（`add-parts`）。
- [x] **P0 · 暂停空闲自动释放 Offscreen 文档（2026-12-04）**：在 `background.js` 接入 3 分钟空闲 `chrome.alarms` 回收机制，暂停超时自动关闭 `player.html` 并保留 `paused` 断点，续播无缝重建。
- [x] **P0 · 后台播放韧性增强（2026-12-04）**：抽取 `playback-policy.js`；`player.js` 支持 `ended`/播放态失效恢复与 B 站过期直链限频刷新，`background.js` 支持自动切歌失效跳过与连续失败上限熔断。
- [x] **P0 · 播控体验与系统集成补全（2026-12-04）**：`player.js` 补全 `MediaSession` 上下曲/停止与 `setPositionState`；`popup.*` 实现音量 `input` 实时调节、`change` 持久化与一键静音；新增 `theme-init.js` 消除深色闪白；`library.js` / `options.js` 支持删除并重添预设曲目。
- [x] **P1 · 建立零依赖单元测试套件（2026-12-04）**：新增 `tests/`（基于 Node.js 内置 `node:test`），覆盖 `playlist.js`、`shuffle.js`、`playback-policy.js`、`bilibili.js`、`library.js` 与 `scripts/package-release.mjs`。
- [x] **老项目接入独立开发者黄金模板（2026-12-04）**：完成只读体检，不覆盖原有业务文件补齐 6 份 SSOT 文档、`.agents/` 分层规则与 5 个 `qingyinxia-*` SOP 技能、CI 工作流及零依赖仓检门禁。
