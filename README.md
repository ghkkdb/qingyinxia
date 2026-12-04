<p align="center">
  <img src="docs/assets/logo.png" alt="轻音匣图标" width="96" height="96">
</p>

<h1 align="center">轻音匣（Qingyinxia）</h1>

<p align="center">
  一款<strong>极简、极轻量消耗</strong>的 Chrome / Microsoft Edge Manifest V3 后台音乐播放器扩展——零运行时依赖、零构建打包、零全局网页注入。
</p>

<p align="center">
  <a href="https://microsoftedge.microsoft.com/addons/detail/ioakgoejchefonpflpgkaacogahfapkp">
    <img src="https://img.shields.io/badge/Microsoft%20Edge-商店直接安装-0078D7?logo=microsoftedge&logoColor=white" alt="Microsoft Edge 加载项商店">
  </a>
  <a href="manifest.json">
    <img src="https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-225d3d" alt="Manifest V3">
  </a>
  <a href="docs/ARCHITECTURE.md">
    <img src="https://img.shields.io/badge/Runtime%20Deps-Zero-brightgreen" alt="Zero Runtime Dependencies">
  </a>
  <a href="https://github.com/ghkkdb/qingyinxia">
    <img src="https://img.shields.io/badge/GitHub-ghkkdb%2Fqingyinxia-181717" alt="GitHub">
  </a>
</p>

<p align="center">
  <a href="https://microsoftedge.microsoft.com/addons/detail/ioakgoejchefonpflpgkaacogahfapkp">
    <img src="docs/assets/promo.png" alt="轻音匣 · 浏览器后台音乐播放器" width="440">
  </a>
</p>

> 把 B 站视频链接或 HTTPS 音频直链放进歌单，关掉网页和弹窗也能在后台稳稳听歌；停止或长时间暂停后自动释放后台进程，不抢电脑内存。
>
> **Microsoft Edge 加载项商店直达链接**：https://microsoftedge.microsoft.com/addons/detail/ioakgoejchefonpflpgkaacogahfapkp

---

## 界面预览

### 弹窗播控（浅色 / 深色双主题）
![轻音匣弹窗播控浅色与深色预览](docs/assets/screenshot-player.png)

### 音乐后台（多歌单管理与批量导入）
![轻音匣音乐后台歌单管理预览](docs/assets/screenshot-library.png)

---

## 核心特性

### 极轻量低耗设计
- **按需生灭的 Offscreen 播放页**：仅在播放时创建后台音频文档，点击停止、播完（非循环）、定时到期或**暂停空闲 3 分钟**后自动关闭释放内存，恢复播放时从 `chrome.storage.session` 断点无缝续播。
- **零全局 Content Script**：不向任意网页注入脚本，不增加普通标签页内存负担；仅在打开弹窗时按需通过 `activeTab` 检测当前标签页。
- **零后台轮询**：通过关键状态检查点 + 弹窗本地低频推算同步进度，后台播放期间 Service Worker 正常休眠。
- **大歌单流畅渲染**：事件委托 + CSS `content-visibility: auto` + B 站 `cid` 会话缓存（减少一半 API 请求）+ 批量导入合并写库（470+ 首合集导入 < 1 秒）。

### 顺手克制的播控体验
- **多音源与容错**：支持 B 站完整视频链接、纯 `BV` 号、`b23.tv` 短链自动展开、B 站多 P 全部分集与公开合集 / 收藏夹导入，以及标准 HTTPS 音频直链（MP3 / M4A / FLAC / OGG / OPUS / WAV 等）。
- **后台播放韧性**：B 站音轨提供「优先高音质 / 省流」选项；长时挂机 CDN 签名过期自动限频刷新续播，列表循环/随机模式下遇失效视频自动跳过（带连续失败上限熔断）。
- **弹窗一键收歌与快捷筛选**：浏览 B 站视频页时点开弹窗可一键收录当前页；支持 `/` 唤出折叠式筛选、点击曲名自动定位当前播放歌曲。
- **睡眠定时**：支持 `15 / 30 / 60 分钟` 以及「**播完本首**」停止（单曲循环下同样精准拦截停止）。
- **系统集成与主题**：完整支持系统媒体键（耳机/键盘/任务栏控制卡片上下曲、播放暂停与进度同步）、音量拖动实时生效与一键静音、**浅色 / 深色 / 自动（跟随系统）**三态无闪白主题。

### 歌单后台管理（首页）
- 创建、改名、删除多个歌单，支持任意曲目行内直接点播、搜索筛选、改名、删除（含预设曲目）。
- 支持**多选批量操作**（批量加入指定歌单、批量移出/删除）、一键排序（曲名 A→Z / Z→A / 反转）、置顶与原生拖拽排序。
- 支持单歌单 JSON 导入/导出，以及**整库备份与合并恢复**（含全部歌单与偏好设置）。
- 仓库内置示例歌单：[outputs/如歌如梦-B站合集.json](outputs/如歌如梦-B站合集.json)，可在首页点击「批量导入」直接体验。

---

## 安装与使用

### 方式一：Microsoft Edge 商店直接安装（推荐）
直接打开 Edge 加载项商店页面点击「获取」即可安装：

- https://microsoftedge.microsoft.com/addons/detail/ioakgoejchefonpflpgkaacogahfapkp

### 方式二：本地加载源码（Chrome / Edge 开发者模式）
1. 克隆本仓库：
   ```bash
   git clone https://github.com/ghkkdb/qingyinxia.git
   ```
2. 打开 Microsoft Edge（`edge://extensions/`）或 Chrome（`chrome://extensions/`），开启右上角「开发人员模式」。
3. 点击「加载解压缩的扩展」，选择本仓库根目录即可使用。

### 导入内置示例歌单
1. 点击浏览器工具栏「轻音匣」图标，再点击右上角「首页」进入音乐后台。
2. 点击「批量导入」，选择本仓的 [outputs/如歌如梦-B站合集.json](outputs/如歌如梦-B站合集.json) 即可一键导入。

---

## 快捷键一览

| 作用域 | 按键 | 功能 |
|---|---|---|
| 全局（可在浏览器扩展快捷键页修改） | `Alt + Shift + M` | 播放 / 暂停 |
| 全局（无默认热键，按需自选绑定） | `next-track` / `previous-track` | 下一首 / 上一首 |
| 弹窗内（非输入框焦点） | `Space` | 播放 / 暂停 |
| 弹窗内 | `←` / `→` | 快退 / 快进 5 秒 |
| 弹窗内 | `↑` / `↓` | 音量 +5% / -5% |
| 弹窗内 | `M` | 静音 / 取消静音 |
| 弹窗内 | `/` · `Esc` | 展开 / 关闭歌单筛选 |

---

## 权限与隐私说明

轻音匣坚持**最小权限**与**数据完全留在本地**：
- 歌单、偏好与播放进度仅保存在本机浏览器存储（`chrome.storage.local` / `session`），无账号体系、无云端上传、无行为埋点。
- `offscreen`：按需承载后台 `<audio>` 播放并在空闲/停止时关闭释放。
- `storage` / `alarms`：持久化歌单偏好、睡眠定时与暂停空闲释放。
- `activeTab`：仅在用户点击扩展图标时按需读取当前标签页链接以提供「一键收录」，不申请全局网页权限。
- `declarativeNetRequestWithHostAccess` + 白名单 B 站域：仅为本扩展自身发起的 B 站音轨请求附加 `Referer`（`credentials: 'omit'`），以及展开用户主动粘贴的 `b23.tv` 短链。

---

## 本地验证与打包

项目本体零外部依赖；开发脚本与自动化测试使用 Node.js 18+ 内置模块：

```bash
# 1. 运行仓库健康与防规则腐烂门禁
node .agents/scripts/check_repo_health.mjs --root . --strict

# 2. 运行零依赖单元测试套件
node --test

# 3. 预览将打入商店包的纯运行时白名单文件
node scripts/package-release.mjs --dry-run

# 4. 按白名单打包发布包与 SHA-256 校验和（输出至 release/v<version>/）
node scripts/package-release.mjs

# 5. 可选：无头 Chrome 长时播放与内存回收压测（Windows，参数为分钟数）
node scripts/profile-playback.cjs 2
```

---

## 工程文档导航

- [产品规格（SPEC）](docs/SPEC.md)：定位、核心循环与 Non-Goals（明确不做频谱/悬浮球/本地大缓存）
- [系统架构（ARCHITECTURE）](docs/ARCHITECTURE.md)：模块分层、双存储数据流与永久不变量
- [架构决策日志（DECISIONS）](docs/DECISIONS.md)：轻量 ADR，记录核心技术取舍
- [任务看板（TASKS）](docs/TASKS.md)：迭代进度与已归档记录
- [里程碑日志（CHANGELOG）](docs/CHANGELOG.md)：版本变更摘要
- [运行与发版手册（RUNBOOK）](docs/RUNBOOK.md)：加载、压测、打包与排障
