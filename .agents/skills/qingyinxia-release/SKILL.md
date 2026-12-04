---
name: qingyinxia-release
description: 在 轻音匣 准备构建测试包或正式发版时使用，执行干净工作区校验、版本同步、全量回归、打包验包、不可变 Tag 与制品归档 SOP。
---

# 轻音匣 · 发版与制品归档 SOP（Release）

## 执行步骤（按顺序过门禁）

1. **核对工作区与分支状态**：确认处于目标发布分支且工作区干净（`git status --short` 为空），避免把未追踪临时改动打进发布包。
2. **单点升版与变更记录**：按语义化版本递增版本号，确认所有配置文件中的版本保持一致；将 [CHANGELOG.md](../../../docs/CHANGELOG.md) 中 `[未发布]` 整理为正式版本条目并同步 [RUNBOOK.md](../../../docs/RUNBOOK.md)。
3. **全量验证**：按 `qingyinxia-verify` 运行 `node .agents/scripts/check_repo_health.mjs --root . --strict`、模块语法/单元测试及 `node scripts/profile-playback.cjs`，确保退出码均为 `0`。
4. **独立自审**：对照 `qingyinxia-review` 复核本次发布包含的提交范围与回滚方案。
5. **构建与验包**：按 [RUNBOOK.md](../../../docs/RUNBOOK.md) 构建最终制品，校验签名/哈希（SHA-256）及产物内不含调试测试代码或敏感文件。
6. **打不可变 Tag 并推送**：
   ```bash
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   ```
7. **四权分离归档**：源码 Tag 留 Git，制品与校验和上传至 Releases / 对象存储，私钥与发布凭据单独保管，不留单点风险。
