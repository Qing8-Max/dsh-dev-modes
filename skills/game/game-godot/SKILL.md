---
name: game-godot
description: Godot 4 引擎工作流：项目结构、场景/节点编辑工具、headless 与运行中验证、性能与导出；项目含 project.godot / *.tscn / *.gd 时加载。
whenToUse: 项目有 project.godot 或 .tscn/.gd 文件，需要跑场景、改节点与脚本、做逻辑测试或导出时。
---

# Godot 4 工作流

## 识别与结构

- 项目文件：`project.godot`（输入映射、自动加载、渲染设置）、`.tscn` 场景、`.gd` 脚本、`.tres` 资源、`export_presets.cfg`。
- 版本：`godot --version` 或读 `project.godot` 的 `config/features`；Godot 3 与 4 的 API/插件不通用，别照搬。
- 节点路径、`@export` 参数、`Autoload` 单例、信号连接保持既有约定；改之前先读同场景的其他脚本。

## 工具：先确认名字，再调用

Godot 通过 MCP 工具操作，**不要用 shell 启动 Godot**：沙箱会拦 `user://` 写入，导致 signal 11 崩溃。

工具的真实名字取决于宿主挂载的前缀（本机是 `mcp__godot__` 前缀，有的宿主直接暴露 `godot_`）。**第一次用之前先看工具列表**，再按下表找等价工具：

| 需要做的事 | 工具（去掉前缀后的名字） |
|---|---|
| 脚本语法检查 | `validate`（`scriptPath` / `source`） |
| 场景完整性 / 结构校验 | `validate`（`scenePath`，可带 checks） |
| 读场景树 | `get_scene_tree` |
| 增删改节点与属性 | `add_node` / `set_node_properties` / `get_node_properties` / `delete_nodes` / `duplicate_node` / `move_nodes` |
| 批量改场景（一次保存） | `batch_scene_operations` |
| 挂脚本、连信号 | `attach_script` / `connect_signal` / `get_node_signals` |
| 新建场景 / 资源 | `create_scene` / `create_resource` / `set_resource_properties` |
| 项目设置、自动加载 | `get_project_settings` / `set_project_setting` / `list_autoloads` / `add_autoload` |
| 启动游戏（带窗口） | `run_project` |
| 运行中查/改/截图/输入 | `run_script` / `get_ui_elements` / `simulate_input` / `take_screenshot` |
| 运行中性能 | `profile_project` / `start_profiler` / `stop_profiler` |
| 读运行日志 | `get_debug_output` |
| 结束运行 | `stop_project` |
| 纯渲染检查（不接管会话） | `render_movie` |
| 导出 | 项目需先有 `export_presets.cfg`；导出用 CLI（见下） |

> 不存在 `godot_headless_op`、`godot_validate_script` 这类"一个万能工具"：headless 校验就是 `validate`，静态场景改动就是 `add_node`/`batch_scene_operations`。

## 运行与验证

- 语法/场景：先 `validate`，报错就先修，不要带病运行。
- 交互运行：`run_project`；它有会话概念，接管用户已开的实例时返回 `external:true`，此时**不要杀进程**。
- 逻辑验证优先 `run_script`（在游戏里跑一段 GDScript 断言，比抓画面稳定）。
- 画面/手感：`take_screenshot` + `simulate_input`，把"操作步骤 → 预期 → 实际截图"写进交付说明。
- 日志：`get_debug_output`；脚本报错先看 `errors` 再猜。
- 性能：改前改后各 `profile_project` 一次，给数字（帧时间/绘制调用/实例数），没有数据不说"优化了"。

## 静默运行

窗口可见性规则（静默/可见两种模式、移窗命令、挪不走怎么说明）统一见 `game-run-visibility`，本文件不重复。

## 导出

```powershell
& "<Godot 可执行文件>" --headless --path "<项目>" --export-release "Windows Desktop" "<产物路径>"
```

- 先确认 `export_presets.cfg` 里有对应预设、导出模板已安装（`--headless --export-debug` 也会因缺模板失败）；
- `--headless` 只用于不需要渲染的导出流程；导出后启动一次产物，确认场景与资源加载，而不是只看退出码。

## 输入与架构（写玩法前）

- 输入映射写在 `project.godot` 的 Input Map，脚本里只用动作名（`Input.is_action_pressed("jump")`），不写 `KEY_*`。
- 角色/敌人行为按 `gameplay-architecture` 落地（状态即节点 + 单一 `change_state`），不要一堆 bool。
- 存档用 `user://`，按 `gameplay-systems` 的 schema + 原子写。

## 验证清单

- [ ] 改动的场景/脚本能被引擎加载（`validate` 无错误）
- [ ] 运行或 `run_script` 断言通过，`get_debug_output` 无 error
- [ ] 画面/手感类改动有截图或状态导出对照
- [ ] 涉及发布时：预设存在、导出产物能启动