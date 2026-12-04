# 轻音匣 · 架构决策日志（DECISIONS / ADR）

> 用于记录“**为什么这么选、放弃了哪些替代方案、什么条件下可以推翻**”，防止后续迭代或 AI 会话误拆刻意设计的权衡。架构结构见 [ARCHITECTURE.md](ARCHITECTURE.md)。

## 记录模板

```markdown
### ADR-NNN · <决策标题>（YYYY-MM-DD · Accepted）
- **背景**：面临什么约束或问题？
- **决策**：最终选择了什么方案？
- **放弃方案**：对比过哪些备选方案？为何不选？
- **影响**：带来的收益与新增约束。
- **推翻条件**：什么前提变化时应重新评估此决策？
```

---

### ADR-001 · 采用独立开发者黄金模板治理工程与 `.agents/`（2026-12-04 · Accepted）

- **背景**：单人高频迭代浏览器扩展与多 AI 会话协作时，容易出现文档与代码脱节、优化需求散落以及历史架构边界被误改的问题。
- **决策**：以老项目渐进方式接入六份 SSOT 文档、分层 `.agents/` 规则与 5 个 `qingyinxia-*` SOP 技能，并用 `check_repo_health.mjs` 强制把关。
- **放弃方案**：把所有规范写进一份长文档，或靠人工记忆维护版本与规则一致性。
- **影响**：日常改动需按 [TASKS.md](TASKS.md) 推进并过仓检门禁；换来极低上下文开销和稳定的跨会话接续。
- **推翻条件**：项目发展为多人多子包 Monorepo 时，可升级为按子包独立治理。

### ADR-002 · 坚持零运行时依赖原生 ES Modules + Offscreen 按需生灭（2026-12-04 · Accepted）

- **背景**：项目核心目标是“极简、极轻量消耗”，浏览器弹窗会被频繁开关，且 MV3 Service Worker 不能直接承载 `<audio>`。
- **决策**：扩展本体使用纯原生浏览器 ES Modules + CSS 变量（零打包、零框架），音频播放放在按需创建的 Offscreen 文档（`player.html`），停止/空闲/异常时主动关闭释放。
- **放弃方案**：引入 React/Vue + Vite 构建链，或常驻隐藏标签页/常驻 Offscreen 页面。
- **影响**：打包体积极小、弹窗冷启动极快、闲置内存近乎为零；约束是 UI 代码需手动做好事件委托、增量更新与防强制回流。
- **推翻条件**：若未来产品演进为高度复杂的富客户端视图且原生 DOM 维护成本明显高于框架收益时，再评估引入超轻编译型方案。

### ADR-003 · 仅用扩展范围 DNR 会话规则解析 B 站音轨，拒绝全局 Content Script（2026-12-04 · Accepted）

- **背景**：B 站 DASH 音轨请求需要合法 `Referer`，同时扩展必须保持最小权限和零网页内存开销。
- **决策**：通过 `declarativeNetRequest.updateSessionRules` 仅对 `initiatorDomains: [chrome.runtime.id]` 发往白名单 B 站域的请求附加 `Referer`，API 调用统一 `credentials: 'omit'`。
- **放弃方案**：向所有网页或 B 站页面注入常驻 Content Script 抓取页面数据。
- **影响**：不向任何普通网页增加一丝内存消耗，且易于通过 Edge/Chrome 商店最小权限审查；约束是无法访问需要用户登录态的受限音轨（如大会员专属）。
- **推翻条件**：仅当产品明确转向“需要读取用户个人登录收藏夹”且愿意承担对应隐私审查成本时才重新评估。

### ADR-004 · `storage.local` 与 `storage.session` 分层存储 + 本地低频进度推算（2026-12-04 · Accepted）

- **背景**：如果在后台高频每秒广播播放进度，会持续唤醒 Service Worker 并增大 IPC 与 CPU 开销。
- **决策**：歌单与用户偏好存 `storage.local`；播放快照（`currentTime`、`advancing`、`sampledAt`）、随机队列与定时截止时间存 `storage.session`；Popup 打开时仅按 `sampledAt` 本地每 500ms 推算进度，关闭即停。
- **放弃方案**：在 `player.js` 用 `timeupdate` 每秒频繁向后台与前端发消息同步进度。
- **影响**：后台播放期间几乎零 IPC 通信与零 Service Worker 唤醒；约束是播放器在 `waiting`/`seeking`/`seeked`/`pause`/`playing` 等关键状态跳变点必须准确打点 `checkpoint`。
- **推翻条件**：无；该模式是 MV3 轻量后台播放的最优解之一。
