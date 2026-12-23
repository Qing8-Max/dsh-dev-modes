---
name: game-run-visibility
description: 运行游戏时的窗口可见性规则：静默运行（不挡用户）与可见运行两种模式的统一做法，含 Godot/Unity/Unreal/Cocos 与浏览器预览的移窗命令；引擎技能只引用本文件，不各自复制。
whenToUse: 需要启动带 GUI 的引擎、编辑器或浏览器预览来真实运行游戏、看画面或调手感时。
---

# 运行可见性

系统提示里有「静默运行」段落时按 A 走；没有或写着「可见运行」时按 B 走。

## A. 静默运行（不挡用户）

- **优先无窗口**：能 headless 验证的（编译、逻辑测试、资源导入、数据校验）一律 headless，不要为了"顺便看看"开窗口。
- 必须开 GUI 时，启动后**立刻**移出可视区，别只说不动：
  - 通用（Windows，任何引擎/编辑器/浏览器）：
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<window-quiet.ps1 的绝对路径>" -Action hide -ProcessId <PID>`
    （该脚本由 `dsh-native-shot` 提供；系统提示「静默运行」段落里会给出可直接使用的绝对路径）
  - 按标题片段移：`-Action hide -Title "Godot"`；列出当前可见窗口：`-Action list`
  - Godot 内部（无闪烁，首选）：在 MCP 工具里 `eval "DisplayServer.window_set_position(Vector2i(20000, 20000))"`
- 不要全屏、不要置顶、不要抢焦点；不要用 `alt+tab` 之类的手段把窗口藏起来。
- 用户要看效果时先问，同意后 `-Action show` 还原，看完再移走。
- 挪不走的窗口（全屏独占、某些原生对话框）**如实说明**"这个窗口挪不走"，不要假装已经藏好。

## B. 可见运行

- 允许窗口出现在前台，按需启动即可；
- 仍然不要主动抢焦点：不自动置顶、不自动全屏、不在用户打字时弹窗；
- 长时间（>1 分钟）的首次导入/cook/编译，先说一句再跑。

## 通用

- 启动面向前台的进程前，确认它不是"用户已经开着的实例"：Godot/Unity/UE 的 MCP 会话可能接管已有实例，接管时**不要杀进程**。
- 关于 `window-quiet.ps1` 的路径：以 `dsh-native-shot` 安装包根目录为基准，用 `process`/`import.meta.url` 推导，不要写死某台机器的绝对路径。
- 移窗失败要能被验证：移完读一次窗口列表确认它不在可视区，别假设命令成功。
