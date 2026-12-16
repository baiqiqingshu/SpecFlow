# 项目建档 / project

- AR 相对输入：无
- 补充输入：项目编号、负责人确认的边界、仓库清单及流程模式。
- 执行规则：核对同编号与外部 ID，区分 code 和 config，逐仓确认 URL、默认分支和唯一 id，不含凭据。用 upsert 建 project，核对自动生成的 4 篇项目 spec（index.md、architecture.md 含数据库设计、features.md、evolution.md）；已有项目只更新确认字段，不重建。
- AR 相对输出：无，见下方产物
- 产物与完成条件：项目实体、仓库映射、缺失信息和待初始化章节。
