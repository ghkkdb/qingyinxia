---
name: qingyinxia-doc-sync
description: 在完成任务、功能收口、架构调整、切换新会话前或发布前使用，对照 git diff 精准同步六份核心文档并巡检 .agents/ 规则是否过时，防止文档与规则腐烂。
---

# 轻音匣 · 文档收口与防规则腐烂（Doc Sync）

## 步骤 1：盘点真实改动

先运行只读命令确认实际变更范围：

```bash
git status --short
git diff --stat
```

## 步骤 2：按变更类型同步文档

| 本次变更内容 | 必检同步目标 |
|---|---|
| 任务推进/完成、切换会话收口 | 更新 [TASKS.md](../../../docs/TASKS.md)（勾选完成项、保持焦点合理；日常进展不写入 `CHANGELOG.md`） |
| 产品范围或核心交互变更 | 核对并更新 [SPEC.md](../../../docs/SPEC.md) |
| 模块分层、永久不变量、验证命令变更 | 更新 [ARCHITECTURE.md](../../../docs/ARCHITECTURE.md) |
| 重要架构取舍或推翻既有方案 | 在 [DECISIONS.md](../../../docs/DECISIONS.md) 追加一条 ADR |
| 完成正式版本或关键基准调整 | 在 [CHANGELOG.md](../../../docs/CHANGELOG.md) 追加 3~5 条里程碑摘要 |
| 构建、部署、环境变量或换机步骤变化 | 同步 [RUNBOOK.md](../../../docs/RUNBOOK.md) 与 `.env.example` |

## 步骤 3：防规则腐烂与门禁复核

1. 检查 [AGENTS.md](../../../AGENTS.md) 与 `.agents/rules/` 是否出现已过时的版本号、行号或已被脚本接管的冗余说教，若有则删简。
2. 运行 `node .agents/scripts/check_repo_health.mjs --root . --strict` 确认全部文档无断链、无本机路径泄露且退出码为 `0`。
3. 向开发者汇报同步摘要与建议的原子提交信息（未经明确要求不自行提交）。
