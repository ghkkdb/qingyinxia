---
trigger: glob
globs: "*.js, *.html, *.css, manifest.json, scripts/**/*, tests/**/*"
description: "轻音匣编码阶段必须遵守的轻量化不变量、状态边界与反模式黑名单。"
---

# 核心工程不变量与避坑清单

## 稳定契约

1. **零运行时依赖与零构建**：扩展本体保持纯原生浏览器 ES Modules + CSS 自定义属性，不引入打包器或运行时第三方库。
2. **Offscreen 按需生灭**：后台音频文档（`player.html`）仅在播放需要时创建，停止、结束（非循环）、定时到期、异常或空闲超时后必须关闭释放，断点通过 `chrome.storage.session` 衔接。
3. **单一数据源与串行写入**：
   - 播放模式、音质、睡眠定时枚举集中在 `playback-modes.js`；
   - 曲库修改统一经 `library.js` 的 `updateLibrary` 串行队列写入 `chrome.storage.local`；
   - 播放控制指令与状态检查点统一经 `background.js` 的串行队列调度。
4. **权限最小化与请求隔离**：仅允许 HTTPS 链接与白名单 B 站域名；`declarativeNetRequest` 会话规则必须限定 `initiatorDomains: [chrome.runtime.id]`，B 站 API 请求保持 `credentials: 'omit'`。
5. **存储向后兼容**：变更 `chrome.storage.local` 或 `chrome.storage.session` 字段时，必须兼容既有数据结构（例如保留旧版 `userTracks` 读取回退）。

## 项目反模式黑名单（Never-Do）

- 禁止向所有网页注入全局 Content Script（如需读取当前标签页信息，仅在用户点击触发时按需使用 `activeTab`）。
- 禁止引入 WebAudio / `AnalyserNode` 音频频谱、高频 `requestAnimationFrame` 或后台常驻轮询计时器。
- 禁止在 Popup 或 Options 渲染长列表时为每行绑定独立闭包事件或在 `storage.onChanged` 收到非曲库变更时全量重建列表 DOM。
- 禁止在未读取 [ARCHITECTURE.md](../../docs/ARCHITECTURE.md) 与 [DECISIONS.md](../../docs/DECISIONS.md) 前删除既有并发锁、防竞态 `AbortController` 或 `sampledAt` 时间戳防回退校验。
- 禁止将本机绝对路径、真实密钥、打包压缩包或临时日志写入源码与文档。
