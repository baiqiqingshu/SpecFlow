# SpecFlow 示例种子

- `code/`：很小的 Node 会议室预约示例代码，首次启动且 `config.json` 中 `demo` 为 `true` 时复制到 `data/demo-code/`，用于本地快速验证工作流（按 AR-001 实现冲突检查）。
- 规格仓 `data/demo-repo/` 由首次启动自动生成（园区会议室预约平台，项目 `ROOM`，用户 `demo`，分支 `users/demo/booking`），不随包携带 `.git`。
- 想重新生成示例：先退出 SpecFlow，再删除 `data/demo-repo` 与 `data/git.json`（源码态为 `.local/`），重新启动。
