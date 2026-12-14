# 隔离测试 / test

- AR 相对输入：requirement.md design.md
- 补充输入：AR 根下 `cases/<case>.json` 用例清单、目标构建、隔离环境和授权数据。
- 执行规则：确认不会连生产，准备可清理的独立数据和模拟依赖。逐例执行并比较预期与实际，Web 交互用 webapp-testing。每次执行新建 run，parent=case 编号，evidence 写版本、环境、步骤和脱敏证据；失败保留原记录，重测另建。
- AR 相对输出：无，见下方产物
- 产物与完成条件：AR 根下 `verification/<run>.json` 的 run.result 为 passed、failed 或 blocked；不能执行说明阻塞，未跑单列，按 AC 汇总。
