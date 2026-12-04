---
name: qingyinxia-verify
description: 在修改 轻音匣 的源码、配置、测试或文档后使用，运行仓检门禁、模块语法/单元测试与按需内存压测，并以机器退出码作为唯一验收依据。
---

# 轻音匣 · 回归验证与仓检（Verify）

## 步骤 1：运行仓库健康门禁

```bash
node .agents/scripts/check_repo_health.mjs --root . --strict
```

脚本位于 [check_repo_health.mjs](../../../.agents/scripts/check_repo_health.mjs)。确保退出码为 `0` 且无断链、绝对路径泄露、规则腐烂或密钥契约异常。

## 步骤 2：运行模块语法校验与自动化测试

```bash
# 1) 校验根目录 ES 模块与脚本语法（零依赖）
node -e "const fs=require('fs'),cp=require('child_process');for(const f of fs.readdirSync('.').filter(x=>x.endsWith('.js'))){cp.execFileSync(process.execPath,['--check',f],{stdio:'inherit'})}"

# 2) 若已建立 tests/ 单元测试，运行内置测试器
node --test
```

**判定标准**（缺一不可）：
- 所有执行命令进程退出码为 `0`；
- 无静默吞错、超时卡死或未执行跳过关键断言的情况；
- 若本机缺少必要运行环境（如无头 Chrome/Edge）导致压测无法执行，**必须明示验证受阻**，严禁声称通过。

## 步骤 3：分层测试提示

- **日常纯逻辑改动**（链接解析、洗牌队列、曲库模型）：优先跑毫秒级 `node --test` 与语法校验；
- **涉及 Offscreen 生命周期、B 站解析、内存回收或发版前**：额外运行 `node scripts/profile-playback.cjs 2`（发版基准跑 30 分钟）核对空闲/停止后 `player.html` 确实释放且 `privateMiB` 无泄漏。

## 步骤 4：进度收口接力

- 若本次改动推进或完成了 [TASKS.md](../../../docs/TASKS.md) 中的任务，或调整了架构/范围契约，验证通过后执行 `qingyinxia-doc-sync` 更新看板与受影响文档（日常任务仅同步 `TASKS.md`，不向 `CHANGELOG.md` 写流水账）。
