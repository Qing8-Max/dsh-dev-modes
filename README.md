# 开发模式合集

一个 bundle，三个 Agent 预设，外加配套技能。装一次，三个模式同时出现在「设置 → Agent 预设」。

## 1.18.11 MCP 工具开关与引擎插件开关迁入 dsh-native-shot（概要）

- **迁出内容**：`mcp-gate/`（按角色/按会话隐藏 Godot、Blender、Unreal 的 MCP 工具声明，保留 `/dsh-mcp-gate/*` 路由与状态文件）、`cordis.patch.yml` 中的 `dev-modes-unreal-mcp` 行（Epic 原生 Unreal MCP），以及对应的输入框手动开关与新的引擎插件启用/禁用面板，整体迁入 `dsh-native-shot@1.4.0`。
- **本包保留**：三个 Agent 预设、技能、会话隔离（🔒 禁止读其它会话）、会话删除、按模式工具开关（`preset-tools`）、引擎环境检测（`env-doctor`）。
- **兼容性**：`GET /dsh-mcp-gate/state`、`POST /dsh-mcp-gate/set`、状态目录 `$DSH_HOME/storages/dsh-mcp-gate/` 与角色映射口径保持不变；需要同时启用 `dsh-native-shot`。Unreal MCP 行改为默认禁用，由截图插件的「引擎」面板启用。
- **原因**：MCP 工具开关和引擎插件开关与通知、静默运行、Token 汇总一样，属于日常输入框/Token 管理工具，迁到始终启用的截图插件后不再依赖本包。

## 1.18.10 子代理 Token 汇总迁入 dsh-native-shot（概要）

- **迁出内容**：`rollup/`（`index.js` + `lib/rollup.js` + `lib/usage-fold.js`）、输入框下方的子代理用量摘要、Token 汇总标签页、中文/英文字典与对应测试，整体迁入 `dsh-native-shot@1.3.0`。
- **本包保留**：三个 Agent 预设、技能、会话隔离（🔒 禁止读其它会话）、会话删除、按模式工具开关、引擎环境检测（MCP 工具开关于 1.18.11 迁出）。`cordis.patch.yml` 不再挂载 `dev-modes-rollup`，`package.json` 不再导出 `./rollup`。
- **兼容性**：路由 `GET /dsh-subagent-usage-rollup/rollup`、只读用量投影与界面标签保持不变；原有行为与数据无需迁移，需要同时启用 `dsh-native-shot`。
- **原因**：Token 汇总与通知、静默运行一样，是日常输入框工具；迁到始终启用的截图插件后不再依赖本包。

## 1.18.9 静默运行与桌面通知迁入 dsh-native-shot（概要）

- **迁出内容**：`quiet-run/`、`notify/` 两个宿主模块，`helpers/window-quiet.ps1`、`helpers/window-quiet-watch.ps1`、`helpers/notify-toast.ps1` 三个脚本，以及输入框 dock 的 🔇 静默运行、🔔 桌面通知两个控件，整体迁入 `dsh-native-shot@1.2.0`。
- **本包保留**：三个 Agent 预设、技能、会话隔离（🔒 禁止读其它会话）、会话删除、按模式工具开关、引擎环境检测；MCP 工具开关于 1.18.11 迁出，子代理 Token 汇总于 1.18.10 迁出。`cordis.patch.yml` 不再挂载 `dev-modes-quiet-run` / `dev-modes-notify`，`package.json` 不再导出 `./quiet-run` 与 `./notify`。
- **兼容性**：路由、状态文件（`$DSH_HOME/storages/dsh-quiet-run/state.json`、`$DSH_HOME/storages/dsh-notify/state.json`）与提示词段落顺序保持不变，原有开关状态继续有效；需要同时启用 `dsh-native-shot` 才可用。
- **原因**：本包常被按需禁用，而通知/静默运行是日常输入框工具，迁到始终启用的截图插件后不再依赖本包。

## 1.18.8 游戏小任务分级路由、简报与按风险验证（概要）

- **只改 persona 提示词**：`game` 主会话新增小任务分级路由与简报纪律，8 个游戏 worker 各补一条相称的范围纪律；版本/README/测试同步。未改路由、`allowedAgentPresets`（仍 8 个、默认 `game-programmer`）、工具面、模型/provider、`game` 主会话 high、子代理 low、压缩、通知、权限、清理状态或 profile bundles/dependencies。
- **小任务只派 1 个最合适角色**：单点/局部小改（按钮竖排/收紧、文案、间距、颜色、小样式等）只委派恰好 1 个最合适的 worker（通常 `game-programmer` 或对应美术），不并行，也不自动追加其他角色、`game-qa`、`discuss`、美术或评审，除非用户明确要求或任务涉及核心逻辑、数据、破坏性范围；仅真正的大任务或多个独立部分才拆多角色，且仍不多派。
- **简报短而准**：worker 的 `prompt` 保留用户原意，目标约 **≤10–12 行 / ≤800–1,200 字符**，只写目标、关键路径/约束与验收/返回证据格式；不要抄会话历史、系统规则、完整测试矩阵，也不要补充未要求的测试、文档或重构；范围较大时先在简报中限定最小改动。
- **按风险验证**：小范围 UI/文案/样式只要求 **1 条定向检查 + 1 张受影响状态截图/可视化验证**（能证明改动即可），不做全量测试矩阵/重复截图；核心逻辑、数据、批量或高风险改动才用更全面验证。不默认把 `game-qa` 或独立评审加到每个小任务。主会话整合只提炼结果与证据路径，不复述。
- **worker 范围纪律**：8 个 worker（`game-programmer`、`game-artist`、`game-tech-artist`、`game-unity-programmer`、`game-ue-programmer`、`game-qa`、`game-ue-tech-artist`、`discuss`）均按 brief 范围执行，不主动扩成全面重设计/大扫除/无关文档或测试；单点小改只做最小定向验证；若必须扩大范围或涉及核心逻辑/数据，先报告或只做安全最小改动并说明；原输出纪律保留（退出码/stderr、重读验证、简洁汇报、QA 强制结论格式）。`game-qa` 的 9 次工具调用/60–90 秒硬预算与强制输出格式原样保留。
- **生效**：需完整退出并重新启动桌面 DSH（含托盘）；F5 只刷新客户端不够；旧会话/已存在的子代理不回溯，重启后新的游戏会话与派生的 worker 才使用新规则。

## 1.18.7 游戏子代理默认 reasoningEffort=low（概要）

- **唯一实质改动**：`game` 主会话 `tool-subagent` 配置的 `agentOptions.reasoningEffort` 由 `'off'` 改为 `'low'`（此前 1.18.5/1.18.6 为 off）。主会话自身档位、模型/provider、压缩/pruner、通知、权限、工具体系、清理状态与 profile bundles/dependencies 均未改。
- **覆盖范围**：仍然挂在 `game` 主会话唯一的 `subagent` 工具上，全部 8 个叶子 worker（`game-programmer`、`game-artist`、`game-tech-artist`、`game-ue-tech-artist`、`game-unity-programmer`、`game-ue-programmer`、`game-qa`、`discuss`）共用该默认值；`modelSelection: true`、`modelDiscovery: false`、`agentPreset` 与 8 个 `allowedAgentPresets` 保持不变。
- **生效**：需完整退出并重新启动桌面 DSH（含托盘）；F5 只刷新客户端不够；旧会话/已存在的子代理不回溯，重启后新派生的游戏 worker 才使用 low。

## 1.18.6 游戏 worker 默认输出纪律与例外（概要）

- **范围**：8 个游戏 worker（`game-programmer`、`game-artist`、`game-tech-artist`、`game-unity-programmer`、`game-ue-programmer`、`game-ue-tech-artist`、`game-qa`、`discuss`）的 persona 统一增加“默认输出纪律 + 例外”；`game` 主会话补一条“整合子代理结果时只提炼要点与路径，不整段复述 worker 报告”。仅提示词改动，不改工具/路由/模型/provider、默认 high、子代理 `reasoningEffort: off`、压缩/pruner 配置或 profile 状态。
- **默认纪律（非硬上限，适用角色按有无 shell 调整）**：先定位再跑大输出；大日志/长命令输出重定向到 artifact/临时文件后再读关键错误/头尾；定位或根因确需中间段或完整相关范围时允许读取完整范围，不盲截错误；保留退出码、stderr 与完整证据路径（必要时 `$LASTEXITCODE` / `2>&1`），不吞失败、不伪造成功；同一失败最多一次有依据重试（瞬态/首次引擎启动慢可说明理由重试一次），超时/环境/权限阻塞立即如实报告并给证据路径；大文件用 `read` offset/limit 或定向搜索，修改/重新截图后的重读验证允许并鼓励，不无意义重复读同一版本大文件/图片；最终报告默认简短（约 300–500 中文字/要点，可按复杂度加长并说明原因），含结论/完成状态、改动或产物路径、验证结果与证据路径、阻塞/未决项，不粘贴完整文件或大段日志。
- **`game-qa` 保持强约束**：最多 9 次工具调用、60–90 秒目标、禁止新建/改写/调试测试 helper、首行 `结论：PASS / FAIL / PARTIAL / BLOCKED` 等原规则不变；只补大输出落盘 `qa-artifacts/<timestamp>/`、保留退出码/stderr 与完整证据路径的习惯，未放宽硬预算，未加入重试或重复检查。
- **只读归因（本轮不改 pruner）**：本包内只有 `swe`/`game`/`discuss` 显式挂载 `tool-result-pruner`（阈值 8192、头 4096、尾 1024）；7 个 `game-*` 叶子预设只挂 `compaction-basic`（0.85、保留 0.10、32768），未声明自己的 pruner 配置（root profile 有根级 pruner 8192/4096/1024，服务是否回落到 worker 未做运行时定向验证）。既有 E2E 中成功的 QA 运行 child totalTokens 约 2.9–5.0 万、3–5 步，cacheRead 约占 84–89%，工具结果总字符仅 597–1,717，子报告 673–1,308 字符；失败 QA 过度探索到 17/27 步、65/37 次调用时 child 达 80.9 万/148.7 万 tokens；UE 技术美术 2 次 MCP 枚举返回 82,896 字符。主要放大项是步骤数×上下文重读，其次是大工具输出；最终报告本身占比相对小。后续是否调整 pruner、优先角色与阈值需实测后再定。
- **生效**：需完整退出并重新启动桌面 DSH（含托盘）；F5 只刷新客户端不够；旧会话/已存在的子代理不回溯。

## 1.18.5 游戏子代理默认 reasoningEffort=off（概要）

- **硬默认，不是提示词约束**：`game` 主会话的 `subagent` 工具在 bundle 的 `cordis.patch.yml` 里配置受支持的 `agentOptions.reasoningEffort: 'off'`。工具把该默认值合并到每个派生的子代理选项里，覆盖从父会话继承的 effort（父会话为 high 时，子代理仍是 off）；模型/provider 未写死，仍继承父会话当前路由。
- **覆盖范围**：`game` 主会话通过 `subagent` 派生的全部 8 个叶子角色（`game-programmer`、`game-artist`、`game-tech-artist`、`game-ue-tech-artist`、`game-unity-programmer`、`game-ue-programmer`、`game-qa`、`discuss`）都使用该默认值；主会话自己的模型与思考档位、`swe`/`discuss`/内置预设在主会话或其它模式派生的子代理行为都不变。
- **模型/推理选择器保留**：`modelSelection: true`、`modelDiscovery: false`、`agentPreset` 与 8 个 `allowedAgentPresets` 均未变。调用中显式传 `provider`+`model`（+可选 `reasoning_effort`）时仍按显式选择生效；只传路由不传 effort 仍使用该模型默认 effort；不传路由字段时使用本默认 off。
- **生效条件**：插件属宿主侧加载，需完整退出并重新启动桌面 DSH（含托盘）后生效；F5 只刷新客户端不够。旧会话/已存在的子代理不会被回溯修改。

## 1.18.4 自动压缩阈值统一与加深（概要）

- **阈值统一 611,904**：根级与 `standard`/`ptc`/`cordis`（profile 覆写）以及本包的 `swe`/`game`/`discuss` 与全部 `game-*` 叶子预设，自动压缩触发阈值统一为 `min(1,000,000 × 0.85, 1,000,000 − 384,000 − 4,096) = 611,904` tokens（61.19% 窗口）。`game-*` 之前没有挂 compaction，现在补上同一 `compaction-basic`（只加自动压缩，不加 `/compact` 或工具结果裁剪）。
- **每次压缩更深**：`retainRatio` 统一 0.10 → 保留最近原文 61,600 tokens（原 0.15/0.16 约 92,400/98,560）；摘要输出上限 `maxTokens`：`standard`/`ptc`/`cordis` 与 `game-*` 为 32,768（原 65,536），`swe`/`game`/`discuss` 保持 4,096；`auto: true`、其余压缩策略与角色/工具/权限不变。

## 1.18.3 桌面通知仅主会话（概要）

- **根因**：`agent/turn-stopping` 在主代理每轮停止时都会触发（包括委派子代理后等待结果的中间停止）；旧过滤只排除了 `origin=subagent/side` 的子代理/侧会话，没有排除主会话自己的中间停止，所以主代理等子代理时每隔几轮就弹一次「回复完成」。通知日志里所有 `notify/done` 的会话都是 `delegationDepth: 0` 的顶层会话，没有子代理会话。
- **现在的规则**：只有顶层用户主会话会提醒。`origin=subagent`、`origin=side`、`delegationDepth > 0`，或缺少 `origin` 但有 `parentSession` 的下级会话，`done/question/approval/error` 全部不提醒（用户 `rewind` 分支仍在侧栏，算主会话）。
- **主代理最终完成才提醒**：主代理 `turn-stopping` 时若仍有运行中的下级子代理（沿 `parentSession` 链检查活跃 agent，并用 `subagents.listDescendants` 兜底；300ms 后再复查一次防竞态），按中间停止跳过；没有活跃子代理时的最终停止才通知一次。
- **保留**：通知开关、静音、15 秒去重、DSH 前台不打扰（toast 脚本 `SUPPRESSED`）、托盘气泡与三档提示音；输入框通知按钮提示补充「仅主会话 / 子代理与中间回合不提醒」。

## 1.18.2 game 主会话子代理边界与交接（概要）

- **独立任务新开**：每个独立任务新开子代理，并给精简交接：目标、绝对路径、当前版本/已知事实、关键文件或报告路径、验收标准、禁止事项。
- **仅同任务小修/验证沿用**：同一任务只有小修或验证才沿用/继续该任务的子代理；大任务交付后不把新任务丢回旧子代理。
- **上下文过大/反复压缩/超时/无法收尾即止损**：停止继续堆任务，先要检查点摘要与产物路径，再新开子代理携带精简交接继续。
- **禁止长期复用**：不把同一大子代理跨多个不相关任务长期复用。仅调整 game 主会话 handoff/生命周期规则；路由、QA 预算、工具面（仍仅 `subagent` + `ask_user_question`）与其他角色 personas 均不变。

## 1.18.1 角色与 game-qa 硬约束（概要）

- 游戏角色共 8 个叶子：`game-programmer`（Godot）、`game-artist`（Blender）、`game-tech-artist`（Blender↔Godot 小而紧技术美术）、`game-ue-tech-artist`（Blender↔Unreal 小而紧技术美术，22 工具；1.18.0 新增）、`game-unity-programmer`（Unity C# 骨架）、`game-ue-programmer`（UE；含原生 4 个 Unreal MCP 元工具）、`game-qa`（独立 QA，只报告不修；1.18.0 新增、1.18.1 收紧预算与工具）、`discuss`（既有只读评审）。game 主会话仍只暴露 `subagent` + `ask_user_question`，默认 `agentPreset` 仍为 `game-programmer`。
- **`game-qa`（1.18.1 硬预算版）工具面 13**：核心 5 个 `read, read_image, glob, grep, pwsh`（不含 `skill`、write/edit/apply_patch）+ Godot MCP 仅 8 个 `check_project, validate, run_project, stop_project, get_debug_output, take_screenshot, get_ui_elements, get_scene_tree`；`mcp-gate` 仍为 `game-qa → [godot]`，MCP 指引全部撤回；不派生、无其它引擎 MCP/CUA/terminal/subagent。其它角色工具面不变（programmer 52 / artist 17 / tech-artist 61 / ue-tech-artist 22 / unity 9 / ue-programmer 13 / discuss 7 / swe 21 / game 2）。
- **硬预算**：总预算最多 **9 次工具调用**（或更少），目标 **60–90 秒**内给最终报告；预算用尽/超时立即返回 `PARTIAL/BLOCKED` 与未验证项，不能空手结束或只留中间状态。只验证不开发测试：只跑项目已有测试入口或简单内联 smoke（语法检查/headless 启动/读日志），**禁止新建、改写、修补或调试测试 helper/脚本文件**（包括用 pwsh here-string/重定向生成 `.ps1`/`.gd`）；每个检查最多跑一次，不反复重试或扩展新测试点。环境/权限/命令失败或无法启动 → 立即 `BLOCKED`，不修代码/工程、不换工具反复探索。产物仅可写 `qa-artifacts/<timestamp>/` 或隔离 temp；`pwsh` 非 OS 沙箱。
- **强制输出**：最终第一行必须是 `结论：PASS / FAIL / PARTIAL / BLOCKED` 之一，随后列验收范围、已验证项与证据、失败/阻塞原因、未覆盖项；必须给结论和证据，不留待完美覆盖。game 主会话派 QA 时须给明确范围/已有测试入口，禁止把无边界“完整验收”直接交给 QA；范围大时先问用户或拆小。

| 预设 | id | 用途 |
|---|---|---|
| 软件开发 | `swe` | 读仓库与规范 → 规划 → 小步实现 → 用项目自身的构建/测试验证 → 如实汇报 |
| 游戏开发 | `game` | 原型先行、真实运行验证手感与性能；内置 Godot / Unity / Unreal / Cocos 工作流 |
| 只读讨论 | `discuss` | 能读代码与文档、看图、搜索、提问；不能写文件、跑命令、启动程序 |

## 自带技能

`skills/` 下六个技能由本插件的 `index.js` 在启动时注册进技能目录（`source: bundled`），无需再手动复制到 `~/.dsh/skills`：

- `software-delivery`：软件交付流程清单
- `game-dev-delivery`：游戏交付流程（引擎无关）
- `game-godot`、`game-unity`、`game-unreal`、`game-cocos`：各引擎工作流

如果 `~/.dsh/skills/` 里还留着同名副本，运行时会优先使用本包注册的版本；可以删掉副本以免困惑。

## 自带开关（1.1.0 起）

本包另外挂载**宿主级**插件，所以对**所有** Agent 预设生效（包括内置的 Standard / PTC / Minimal / Creator），不只是本包的三个模式。输入框旁边并排的按钮：

| 按钮 | 作用 | 默认 |
|---|---|---|
| 🔒 禁止读其它会话 | 每个会话独立：锁定时禁止读取 `~/.dsh/sessions/` 等其它会话文件 | 锁定 |

点一下切换，对**当前会话**生效，下一次模型请求立刻起作用。

状态存储（升级后原有设置保留）：

```
$DSH_HOME/storages/dsh-session-lock/policies.json
```

> 这是**提示词级约束**，不是强制拦截：模型被告知规则并遵守，但宿主不会物理阻止。

> 🔇 静默运行与 🔔 桌面通知自 1.18.9 起迁入 `dsh-native-shot@1.2.0`，本包不再提供这两个按钮；原有状态文件与路由不变。

## 子代理 Token 汇总（1.18.10 起已迁出）

原合并进本包的只读 Token 汇总（输入框摘要 + 「Token 汇总」标签页 + 宿主 `rollup/`）已整体迁入 `dsh-native-shot@1.3.0`。路由 `GET /dsh-subagent-usage-rollup/rollup`、投影口径与界面不变；本包不再挂载或导出 `rollup`。

## 安装

```text
plugin_manager → install_bundle → target = 本目录绝对路径
```

或：插件页 → Add plugin → 选择本目录。

安装后验证：`Config.listConfigs`（`@deepseek-ai/dsh-agent-preset`）应出现 `include:preset-swe`、`include:preset-game`、`include:preset-discuss`；`list_plugins` 三行均为 `active`。

已有会话保留原模式，需要**新建会话**才会使用新模式。

## 从文件安装 / 分发

本包不依赖仓库里的任何东西：`index.js` 用 `import.meta.url` 定位自带技能，其余都是静态文件。因此可直接：

- 打包：`pnpm pack`（生成 `dsh-dev-modes-1.0.0.tgz`）
- 分发：把 tarball 或整个目录给另一台机器，用 Add plugin / `install_bundle` 安装
- 发布到插件市场：把包发布到 npm（或推到公开 Git 仓库），再托管一份市场索引 JSON；索引格式见 `dist/market-index.example.json` 与 PUBLISH.md

## 修改

- 预设内容在 `cordis.patch.yml`（三个 `- insert:` 块），改完 `remove_bundle` + `install_bundle` 重装。
- 技能内容在 `skills/`，改完重装或重启生效。
- 图标/文案：`icon.svg`、`locale/*.json`、本 README。
