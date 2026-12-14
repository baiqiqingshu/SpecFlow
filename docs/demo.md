# 本地演示环境实施

在 .local/demo 下独立初始化 perm-admin、perm-config、spec-docs 三仓，不设置 remote，不克隆、不执行原项目。以权限管理项目为参考，采用脱敏样例与独立提交演示角色列表筛选。建立 master 基线和 AR-001 个人/特性分支，配置 SpecFlow 只搜索两处演示代码与配置目录。验收检查原仓状态、三仓隔离、需求上下文、分支差异和工作台状态。

## 本机试用结果

已通过工作台 state、context、compare 验证：文档仓 spec-docs 当前 users/baiqi/AR-001，基线 master；perm-admin 和 perm-config 均检出 feature/AR-001，无远程。个人搜索目录仅含这两个演示仓。演示内容仅存本机 .local，不随本项目提交分发。

打开工作台 → 需求管理 → IR-001 / SR-001 / AR-001 → Skill 工作流 → 预览上下文，可分别比较两个仓与 master 的差异。直接打开 .local/demo/perm-admin/index.html 可试输入 map_editor、空白或不存在的角色。纯前端演示不连接原项目，role-list.json 仅演示配置差异，不会自动被页面加载。5 条用例未执行，交付草稿保留给试用者补充。切换文档仓时请注意重新设置本机搜索目录。
