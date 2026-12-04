# 轻音匣 · AI 协作入口

> 技术栈：`Chrome / Edge MV3 Extension (Vanilla ES Modules, Zero Runtime Deps)` · 本文件为跨工具唯一协作入口，保持精简，不写易变数字快照。

## 文档导航（单一数据源）

- [产品规格（SPEC）](docs/SPEC.md)：极简极轻量定位、核心功能循环与 Non-Goals。
- [系统架构（ARCHITECTURE）](docs/ARCHITECTURE.md)：模块分层、存储边界、永久不变量与验证入口。
- [决策记录（DECISIONS）](docs/DECISIONS.md)：轻量 ADR，记录重要架构取舍与推翻条件。
- [任务看板（TASKS）](docs/TASKS.md)：当前焦点（限 3 项）、验收标准与优化队列。
- [里程碑日志（CHANGELOG）](docs/CHANGELOG.md)：版本里程碑摘要（不记流水账）。
- [运行与发版手册（RUNBOOK）](docs/RUNBOOK.md)：本地加载、长时内存压测、Edge 打包发版与排障。

## 核心工程铁律

1. **先读后改，守住轻量化红线**：修改前先确认 [ARCHITECTURE.md](docs/ARCHITECTURE.md) 的永久不变量与 [DECISIONS.md](docs/DECISIONS.md) 的既有权衡；严禁引入重型构建依赖、全局 Content Script 或常驻后台轮询。
2. **机器门禁为准**：任何功能或结构改动后，必须执行 `node .agents/scripts/check_repo_health.mjs --root . --strict` 与模块语法/单测校验，涉及播放或内存回收改动须跑 `scripts/profile-playback.cjs`，以真实退出码为准。
3. **最小权限与本机路径零入库**：新增权限必须符合浏览器商店单一用途要求；本机环境参数走 `.env`（契约见 [`.env.example`](.env.example)），文档与规则禁止出现本机绝对路径或临时日志链接。
4. **收口同步**：每完成 [TASKS.md](docs/TASKS.md) 中的一项任务、达到里程碑或变更架构契约后，通过 `qingyinxia-doc-sync` 同步进度与受影响文档（日常小步仅更新 `TASKS.md`，不向 `CHANGELOG.md` 写流水账）。

## 项目专属 SOP 技能路由（`.agents/skills/`）

> 通用领域专家技能留在本机或全局目录，不纳入源码版本跟踪；此处仅列本仓强绑定 SOP：

- **需求对齐（改前）**：[`qingyinxia-spec`](.agents/skills/qingyinxia-spec/SKILL.md)
- **回归验收（改后）**：[`qingyinxia-verify`](.agents/skills/qingyinxia-verify/SKILL.md)
- **独立自审（提审前）**：[`qingyinxia-review`](.agents/skills/qingyinxia-review/SKILL.md)
- **文档收口（里程碑）**：[`qingyinxia-doc-sync`](.agents/skills/qingyinxia-doc-sync/SKILL.md)
- **打包发布（发版）**：[`qingyinxia-release`](.agents/skills/qingyinxia-release/SKILL.md)
