---
name: game-cocos
description: Cocos Creator 工作流：3.x/2.x 命令行构建、buildConfig 与平台参数、场景/Prefab 与 .meta/uuid 约定、Web 产物验证与纯逻辑测试；项目含 assets/ + settings/ + package.json 时加载。
whenToUse: 项目有 assets/、settings/、*.scene 或 *.prefab，用的是 Cocos Creator，需要构建、改场景或写脚本时。
---

# Cocos Creator 工作流

## 识别与结构

- 版本：`package.json` 的 `creator.version` / `settings/`（3.x 常在 `settings/v2/packages`）判断 2.x / 3.x；两者命令行参数不同，先 `--help` 确认。
- 结构：`assets/`（场景、预制体、脚本、资源）、`settings/`（项目设置）、`build/`（构建产物）。
- 资源旁边的 `*.meta` 保存 uuid：不要手删、不要手改 uuid；重命名/移动资源用编辑器或资源库工具，否则引用全断。
- 脚本：TypeScript 放 `assets/scripts`，组件用 `@ccclass` / `@property`，组件挂载关系写在场景/预制体里。

## 构建

3.8+ / 3.x 推荐用 **构建配置 JSON**（可进版本库、可复现）：

```powershell
& "<CocosCreator>\CocosCreator.exe" --project "<项目>" --build "configPath=build-config.json"
```

- 也可内联：`--build "platform=web-desktop;debug=true"`（3.6 及更早常见；3.8 起字段名与可选值有变，先 `--help` 或看编辑器"构建发布"面板导出的配置）。
- 2.x 参数不同（如 `--build "platform=web-mobile"`），不要照抄 3.x。
- 产物在 `build/<平台>`；构建日志会报资源缺失与脚本编译错误，**先搜 `error`** 再猜。
- 首次构建会生成/更新 `library/`、`temp/` 等中间目录，属生成物，不进版本库。
- 构建机没登录编辑器时可能要求凭据/许可：失败信息里会写，别用改项目配置的方式绕过。

## 脚本与逻辑验证

- Creator 没有内置单测框架：纯逻辑模块抽成不依赖引擎的 TS，用 node/jest 直接测（`assets/scripts/core/` 之类）。
- 引擎相关行为（生命周期、节点树、物理、UI）要在构建产物或编辑器预览里真实运行验证。
- Web 产物可用本地静态服务器打开（`http://127.0.0.1:<port>`）；注意跨域与 `file://` 限制。
- 桌面/小游戏平台按目标平台的实际运行方式验证，不要用 Web 通过就宣布平台通过。

## 权限与沙箱

- Creator 构建会写用户目录缓存与编辑器设置；权限失败时切完全访问权限重跑，不要改项目配置绕过。

## 工程纪律

- 场景/预制体是结构化文本（JSON），改动尽量小、可 diff；不要整文件重排。
- 改脚本公共接口前搜引用；组件 `@property` 改名会影响场景序列化，需同步迁移。
- 不删用户资源与 `.meta`；需要清理先问。
- 贴图走图集/压缩设置（`*.plist`/自动图集），别把大量独立大图直接塞进包体。

## 静默运行

窗口可见性规则统一见 `game-run-visibility`（编辑器/浏览器预览启动后按当前模式处理）。

## 输入与架构（写玩法前）

- 输入统一成动作名（自建 `InputMap` 表），脚本里不写 `KeyCode.*` 常量散落各处。
- 组件里只做"引擎事件 → 状态机事件"的转接，行为逻辑放 `gameplay-architecture` 的状态类，不要塞进 `update` 的 `if` 堆。
- 存档按 `gameplay-systems`：`sys.localStorage` 或原生文件，但要带版本号与原子写。

## 验证清单

- [ ] 构建成功（日志无资源缺失/脚本错误）
- [ ] 产物能启动，改动涉及的场景行为符合验收
- [ ] 资源与 `.meta` 成对存在，场景打开无丢失引用
- [ ] 纯逻辑模块的测试跑过（若项目有测试脚本）