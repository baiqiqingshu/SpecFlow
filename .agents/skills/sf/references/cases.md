# 验收用例 / cases

- AR 相对输入：requirement.md design.md
- 补充输入：AR.ac、设计分支、已有 case。
- 执行规则：每条 AC 设计正向、反向、边界及必要回归，明确前置和隔离数据、步骤、预期、清理。按编号查重，upsert case，parent 为 AR，acIds 仅用已存在 AC，填写 module、steps、expected、example。
- `parentCase` 可指定同一 AR 下的上级用例编号，空串表示顶层，不可成环。它只改变展示层级，`parent` 始终指向 AR。保留已有附件元数据；新增示例文件通过工作台上传，不直接编辑附件存储文件。附件也会进入规格仓历史，仅使用可共享的脱敏样例。
- AR 相对输出：无，见下方产物
- 产物与完成条件：AR 根下 `cases/<case>.json` 用例实体、覆盖矩阵和缺口；不生成虚假 run。
