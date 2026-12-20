# 隔离测试 / test

- AR 相对输入：requirement.md design.md
- 补充输入：AR 根下 `cases/<case>.json` 用例清单、目标构建、隔离环境和授权数据。
- 执行规则：先确认授权和隔离，不连生产。使用可清理的独立数据、模拟依赖和已有工具；Web 可用已授权的本地工具或人工核验，不自行联网或安装。
- 逐例对照预期与实测。每次执行新建 run，parent=case 编号，evidence 写版本、环境、关键步骤、实际结果和脱敏证据位置。执行受阻记 blocked 并说明原因；未开始不造 run，重测另建并保留历史。
- AR 相对输出：无，见下方产物
- 产物与完成条件：AR 根下 `verification/<run>.json` 的 run.result 为 passed、failed 或 blocked；按 AC 汇总结果与 run 编号，未跑单列原因。
