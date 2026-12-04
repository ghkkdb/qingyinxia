---
trigger: model_decision
description: "修改项目文档、更新任务看板、记录 ADR 决策，或引入第三方依赖/素材/许可时启用。"
---

# 文档单一数据源与合规规则

## 文档职责边界

1. **禁止增生分散文档**：核心信息收敛在 6 份文档——[SPEC.md](../../docs/SPEC.md)、[ARCHITECTURE.md](../../docs/ARCHITECTURE.md)、[DECISIONS.md](../../docs/DECISIONS.md)、[TASKS.md](../../docs/TASKS.md)、[CHANGELOG.md](../../docs/CHANGELOG.md)、[RUNBOOK.md](../../docs/RUNBOOK.md)。
2. **引用代替复制**：架构与规则文档只写长期不变的原则与指针，不手抄易变的计数、行号或版本快照。
3. **控制篇幅**：`TASKS.md` 当前焦点始终不超过 3 项；`CHANGELOG.md` 只记里程碑摘要；为什么做某项权衡写入 `DECISIONS.md`。
4. **可携路径**：文档内的路径与命令只使用相对路径或占位变量，不引用本机绝对路径或被忽略的临时输出目录。

## 外部依赖与许可红线

1. 引入第三方代码包、字体、美术或音频素材前，必须核实可商用许可并登记来源。
2. 严禁将真实密钥、Token 或私有签名文件写入仓库。
