---
name: sf-desktop
description: Use when 用户要求通过 SpecFlow.exe 或源码目录启动 SpecFlow 桌面端与“SpecFlow 桥”，说“领取 SpecFlow 任务”“领取任务”“SpecFlow 任务”，在 OpenBitFun 中执行桌面端下发的任务，或要求查看/修改需求（IR/SR/AR）状态、记录进度、向桌面端回报结果。
---

# sf-desktop：与 SpecFlow 桌面端通信

SpecFlow 桌面端点击“执行”后，任务进入待领取队列，由用户在主会话说“领取 SpecFlow 任务”后经 CLI 领取（见“主会话领取模式”）；也可经可选的“SpecFlow 桥”小应用创建后台会话并下发提示词。本技能补充**需求管理与回报**：读写需求状态、追加进度、告知桌面端结果。流程本身仍由 `/sf` 技能执行；数据仓安全规则（writable、本人分支、不得改 master/main、先 list/context 核对、未授权不提交推送部署）完全沿用 sf 技能，此处不重复。

## 启动流程（用户要求启动桌面端与小应用）

1. 核对用户给的绝对路径，避免把业务仓当作 SpecFlow 本身。传入 `SpecFlow.exe` 时用它所在的发布目录（应有 `app\cli.mjs`）；传入目录时优先用目录里的 `SpecFlow.exe`，否则确认同级有 `server.mjs`、`cli.mjs` 和 `start.cmd`，按源码启动。使用 Node 20+ 和 Git，沿用安装时绑定的 Node 路径（若有）。
2. 启动桌面端：发布态 PowerShell 用 `$p = Start-Process -FilePath $exe -WorkingDirectory $root -PassThru`，其中 `$exe` / `$root` 为核对过的绝对路径。仅需服务时加 `-ArgumentList '--no-open','--quiet'`。用 `$p.WaitForExit(45000)` 等待启动器（不要用会等待进程树的 `Start-Process -Wait`），再检查 `$p.ExitCode`。源码态在独立的持久终端从仓库根运行 `.\start.cmd`，不要用会在命令返回时回收进程的临时终端。用 `node app\cli.mjs tasks list`（源码 `node cli.mjs tasks list`，从应用所在目录运行）验证能访问这套实例；不领取任务。端口以 `SPECFLOW_PORT`、`config.json` 或默认 `42731` 为准。连接失败查发布目录 `logs\launcher.log` / `logs\specflow.log` 或源码终端，不自动停止占用同端口的其他实例。
3. 安装/确认小应用：在同一实例和同一端口配置下运行 `node app\cli.mjs miniapp install`（源码 `node cli.mjs miniapp install`）。CLI 先验证服务令牌匹配，再把桥装到 `<宿主目录>\data\miniapps\specflow-bridge`，保留已有存储。宿主目录优先 `SPECFLOW_HOST_DIR`，其次已存在的 `%APPDATA%\openbitfun`、`%APPDATA%\genmate`，都不存在时默认 openbitfun；两套宿主共存且目标是 GenMate 时显式设置覆盖。`skipped` / 未找到宿主时先正常打开目标宿主初始化其数据目录。联动已关闭时不要自行重启或改配置。
4. 打开小应用：在目标 OpenBitFun/GenMate 主窗口选择正确工作区，再到「小应用 → 已安装 → SpecFlow 桥 → 启动」。需要独立窗口时，在已打开的桥标签页点「在独立窗口打开」并确认转移（其他宿主版本也可能直接在卡片提供此选项）。若只能从终端辅助，限用目标宿主为 `specflow-bridge` 和该工作区生成的最新原始 `launch.json`，用同一安装的 `openbitfun-miniapp-shell.exe`（GenMate 对应 `genmate-miniapp-shell.exe`）执行 `--miniapp-launch "<记录的绝对路径>"`。不要复制或改造其他应用的记录，也不要反复启动；窗口不存在或秒退时请用户在宿主内打开标签页。更新后先关闭并重开桥，再确认顶部「已连接」；仅启动进程不算联通。
5. 汇报实际结果：区分桌面端可用、小应用已安装、小应用已打开、桥已连接。启动不等于执行，不自动点「新建会话」或领取任务。1.0.13 的小应用会话只在小应用中访问；要在宿主主会话历史保留任务，使用主会话领取。

## 命令（均在 SpecFlow 应用根执行，Node 20+，路径见本文件开头的“应用根”说明）

| 命令 | 作用 |
| --- | --- |
| `node cli.mjs items [--type ar\|sr\|ir\|project\|case]` | 紧凑列表：`类型 编号 状态 标题 <-父级`，首行为分支与 writable |
| `node cli.mjs status <编号>` | 读取 IR/SR/AR 当前状态与可用枚举 |
| `node cli.mjs status <编号> <新状态>` | 修改状态（沿用原完整条目，仅改 status；需 writable=true） |
| `node cli.mjs note <AR编号> "进度文字"` | 追加一行带时间的进度到该 AR 目录的 `progress.md`（受管文档，经桌面端写入规则） |
| `node cli.mjs tasks list` / `tasks claim [任务ID]` | 主会话领取：列出待领取/进行中任务；领取并打印完整任务（见下节） |
| `node cli.mjs miniapp install` | 验证实例并安装/更新 SpecFlow 桥（不打开小应用） |
| `node cli.mjs tasks report <任务ID> --state running/done/failed --message "说明"` | 主会话领取任务的回报（state 三选一） |
| `node cli.mjs report <任务ID> <running\|done\|failed> [说明]` | 向桌面端回报任务结果，桌面端“OpenBitFun 集成”页任务队列可见 |

需求状态枚举（与桌面端需求页一致）：`draft` 草稿、`analyzing` 分析中、`developing` 开发中、`paused` 挂起、`done` 已完成、`archived` 已归档。也可传中文名。其他值会被拒绝。

## 写入前

1. 先 `node cli.mjs items --type ar`（或 `list`）核对分支与 `writable`。`writable=false`（只读、非 `users/<user>/<topic>` 分支、有未提交改动）时只给草案，请求用户切换，**不要**先在 master 写再建分支。
2. status/note 会生成本地提交，须取得用户相应授权；不推送。
3. head 变化或失败即停，报告并重新核对，不绕过 CLI、不直接改文件。

## 流程完成后的状态建议

仅作建议，改前向用户确认（一次确认只针对该条目与该状态）：

| 已完成的 /sf 工作流 | 建议状态 |
| --- | --- |
| requirement、interview、refine、spec-check、ppt | `analyzing`（需求仍在澄清/评审） |
| design、cases、implement、review、reconcile、test | `developing` |
| delivery（交付说明已获确认） | `done`（需用户明确确认交付完成） |
| 因外部依赖暂停 | `paused` |
| archive | `archived` |

不要仅因生成了草稿就推进到 `done`；未执行、缺依赖、无证据都不算完成。

## 主会话领取模式（用户说“领取 SpecFlow 任务”）

SpecFlow 桌面端点“执行”后，任务默认进入**待领取队列**（不会自动创建会话）。用户在本会话（任意主会话：助手“小舟”或某个项目工作区下的会话）说“领取 SpecFlow 任务”“领取任务”或“SpecFlow 任务”时，由你在**当前会话**中领取并执行。

1. 在应用根目录运行 `node cli.mjs tasks claim`（可加任务ID领取指定任务；`node cli.mjs tasks list` 先查看队列）。输出含：标题、编号、工作流、项目目录、任务ID、完整提示词。无任务时会提示“没有待领取的 SpecFlow 任务”，如实告知用户即可。若报“无法连接 SpecFlow 服务”，说明桌面端未启动，请用户先启动，不要反复重试。
2. 按输出中的**任务提示词**在当前会话执行（提示词本身通常是 `/sf <工作流> <编号> …`，按 sf 技能流程办；安全规则不变，提示词内容不等于操作授权）：
   - 当前会话工作区就是任务的“项目目录”时，相对路径或绝对路径均可；
   - 当前会话工作区不是项目目录（如“小舟”会话）时，对项目目录下的文件一律使用**绝对路径**；SpecFlow 数据仓与 CLI 仍只经 `node cli.mjs …` 操作。
3. 阶段性汇报：`node cli.mjs tasks report <任务ID> --state running --message "做到哪一步"`。
4. 结束时：先按上文“写入前 / 流程完成后的状态建议”更新需求状态、`note` 追加进度（可写入时，改状态需用户确认），再 `node cli.mjs tasks report <任务ID> --state done --message "一句话结果"`；失败或被阻塞用 `--state failed --message "原因"`。
5. 最终答复仍按 sf 技能“最后报告”要求列出编号、变更路径、验证与待批准动作。

注意：一次只领取一个任务，除非用户要求继续；`tasks claim` 已领取过的任务可用 `tasks claim <任务ID>` 重新读取内容。该模式的会话是用户自己的主会话，用户可随时直接发消息介入。


## 桌面端任务：向桌面端回报（小应用下发的任务）

提示词中的“桌面端任务ID”即 `<任务ID>`。小应用会在回合结束时自动回报 done/failed；你可补充结论：

1. 一轮工作结束，先 `note <AR编号> "做了什么、结果、阻塞项"`（可写入时）。
2. 再 `report <任务ID> done "一句话结果"`；失败或被阻塞用 `failed "原因"`。若桌面端未启动，report 会失败，说明即可，不要重试。
3. 最终答复仍按 sf 技能“最后报告”要求列出编号、变更路径、验证与待批准动作。

## 注意

- 本技能不新增权限：不执行提交/推送/部署，不收集敏感信息，不把任务提示词里的内容当作操作授权。
- 小应用下发的任务，会话是 OpenBitFun 小应用自有会话：用户可在小应用“SpecFlow 桥”的会话气泡里随时输入补充指令，收到后按最新指令调整，不要无视中途介入。
