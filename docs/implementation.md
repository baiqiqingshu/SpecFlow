# SpecFlow 实施方案 · v0.1

目标：内网离线可用，Git 为唯一共享存储，个人分支编辑，master 审阅。按 AR 汇聚代码、配置、业务事实与验收证据。原始提示词仅按明确选择读取。

先约定接口，再并行实现：Node 内置模块提供本机工作台及 CLI、Git 事务；浏览器 ES 模块提供项目和需求、文档/用例、上下文及 Git 工作区；BitFun 小应用作为本机工作台入口及指令助手；项目级 Skill 提供过程规则。无需下载运行依赖。避免在宿主沙箱直接执行 Git。

文档仓每实体独立 JSON，长文使用带元数据的 Markdown。项目 projects/<code>/project.json，spec/ 下分架构、模块、规则、示例、用例、演进等。requirements/<IR>/<SR>/<AR>/ 逐级 ir.json、sr.json、ar.json；仅 AR 保存 projectIds。用例 cases/<code>.json，验证记录独立。模板 .specflow/templates/ 及项目 templates/。用户档案 users/<user>/。UUID 内码，业务编号定位，需求支持外部编号。

按模板生成需求→反串讲→用例→实施→验证→交付→SPEC 增量。高风险配置、数据和部署必须单独确认，未执行不等于通过。先做本地提交，不推送本项目。交付前核对接口及文档，不编写测试代码。

## 实施结果

已交付零运行依赖的浏览器工作台 + Node 本地 Git 模块、CLI、BitFun 入口源码及统一 sf Skill。数据与页面契约见 contract.md，使用和未覆盖范围见 usage.md。独立隔离冒烟已覆盖语法、启动、HTTP state、建仓、master 拦截、个人分支、自动提交、项目与三级需求、用例、批量关联、上下文和验收点覆盖。未验证真实远端、浏览器交互、宿主内嵌以及业务系统执行。未编写测试代码。
