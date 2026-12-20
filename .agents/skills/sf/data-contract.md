# /sf 数据契约

这是技能内部参考，不是工作流。仓内路径统一用 `/`。写前确认 CLI 支持以下路径与关联限制；不兼容或无法确认时停止写入并报告，不尝试旧路径，不直接写文件。

## 路径与关联

- IR：`requirements/<IR>/ir.json`；SR：`requirements/<IR>/<SR>/sr.json`。
- AR 根目录：`requirements/<IR>/<SR>/<AR>/`。其下为 `ar.json`、`requirement.md`、`design.md`、`delivery.md`（规范变更写入交付说明）、`cases/<case>.json`、`cases/groups/<group>.json`（分组可嵌套：group.group 为同一 AR 下的上级分组编号，case.group 可指向任意层级分组）、`verification/<run>.json`。各占位符为对应编号；run.parent 指向 case，但验证文件不放在用例目录中。
- 项目规范：`projects/<code>/spec/*.md`，新建项目包含 4 篇：`index.md`（项目总览）、`architecture.md`（架构与数据库）、`features.md`（功能与业务规则）、`evolution.md`（演进与技术债）；历史文档 rules/debt/database/business-rules/examples/cases 若存在仍可读写，不再新建。
- 同名模板先 `projects/<code>/templates/` 后 `.specflow/templates/`，多项目核实首个直接关联项目与适用范围，冲突先问。
- 问题单：`issues/<ISS>/issue.json`，projectIds、reqIds 仅指向已有项目和 IR/SR/AR，无层级，旧 group 仅保留。文档 `phenomenon.md`、`cause.md`、`solution.md`、`test-steps.md`、`delivery-report.md`、`update-report.md`；历史 plan/delivery/cases-delta 可读。`context <ISS>` 返回 documents、直接 links、展开至 AR 的 requirements（含文档与验收覆盖）及问题单与这些 AR 关联的项目 spec。
- 静态资源：`assets/<rel>` 位于所有者目录（项目为 `projects/<code>/spec/assets/`，AR 与问题单为其目录下 `assets/`）。同所有者文档用 `assets/<rel>` 引用，跨所有者用仓库根相对完整路径引用。仅 AR 与问题单可通过 projectIds 关联项目（问题单另可用 reqIds 关联需求），IR、SR、case、run 均不设置关联，不从上级继承。
- 个人提示词平铺 `users/<user>/<name>-uuid.md`，uuid 由系统生成，不加子目录，不枚举。

## node cli.mjs mutate

每次以 UTF-8 stdin 传单个 JSON 对象，不传文件名或命令行 JSON。以下占位值替换为实际值：

```json
{"head":"最新head","op":"doc","path":"requirements/IR1/SR1/AR123/design.md","text":"合并后的完整正文，不含头部"}
```

- 实体：`{"head":"最新head","op":"upsert","item":{"type":"ar","code":"AR123","title":"标题","parent":"SR1","projectIds":["P1"],"ac":[{"code":"AC1","title":"可验证结果"}]}}`。新建不带 id，更新合并原完整 item，保留 id、code、type、path 和无关字段。parent、projectIds 用编号。项目 repositories 每项含 id、url、defaultBranch、kind（code/config），mode 为 light/standard/strict。
- 批量：`{"head":"最新head","op":"batch","code":"AR123","mode":"add","projectIds":["P1"]}`；add/remove/replace 先逐项确认目标 AR；如会修改任何非 AR 实体，禁止执行 batch。
- 个人提示词仅明确要求时 `{"head":"最新head","op":"prompt","name":"名称","text":"内容"}`，不得收集敏感信息。
