---
name: game-unity
description: Unity 工作流：批处理运行、许可证与日志坑、Test Framework（EditMode/PlayMode）、BuildPipeline 构建、.meta/uuid 与序列化约定；项目含 Assets/ + ProjectSettings/ProjectVersion.txt 时加载。
whenToUse: 项目有 Assets/、ProjectSettings/ProjectVersion.txt、*.unity 场景或 *.prefab，需要跑编辑器、写测试、构建或改资产时。
---

# Unity 工作流

## 识别与结构

- 版本：`ProjectSettings/ProjectVersion.txt`（`m_EditorVersion`），据此找对应 `Unity.exe`（Unity Hub 安装目录，如 `<Hub>\Editor\<版本>\Editor\Unity.exe`）。
- 关键路径：`Assets/` 资源与脚本、`Assets/Editor/` 编辑器脚本、`.asmdef` 汇编定义、`Packages/manifest.json` 依赖。
- 资产类型：`*.unity` 场景、`*.prefab` 预制体、`*.asset`（ScriptableObject）、`*.mat`、`*.anim`。
- `.meta` 必须与资产同生共死：不要手删、不要只拷资产不拷 meta；缺失会重新生成 uuid 导致引用全断。
- 生成物不进版本库：`Library/`、`Temp/`、`Logs/`、`obj/`、`Build/`（以项目 `.gitignore` 为准）。

## 批处理运行

```powershell
& "<UnityEditor>\Unity.exe" -batchmode -nographics -quit `
  -projectPath "<项目>" -logFile "<日志路径>"
```

必知坑：

- **许可证**：首次运行需要已激活的许可证（`-batchmode` 下没有 UI）。日志出现 `No valid Unity Editor license` 时，让人工打开一次编辑器登录，或配置 `UNITY_LICENSE`/许可证服务器；**不要**改项目设置绕过。
- **`-nographics` 与 PlayMode**：`-nographics` 下会跳过渲染与图形相关初始化，PlayMode 测试里涉及渲染、相机、UI 的用例会失败或直接卡住。渲染相关测试**去掉** `-nographics`，并确保有可用显示。
- **日志**：`-logFile -` 输出到 stdout（便于抓管道），文件路径则写入该文件；退出码非 0 时先读日志的编译错误（`error CS`）。
- **退出**：`-quit` 让编辑器跑完退出；没有 `-quit` 的 `-executeMethod` 会一直挂着。
- **首次导入很慢**：首次打开会导入整个 `Assets/`，用后台作业跑，别让前台超时。

## 编辑器方法

- 加 `-executeMethod "Namespace.Class.Method"`，方法必须在 `Editor/` 程序集里可见（`[MenuItem]` 不是必需的）。
- 参数从命令行读：`System.Environment.GetCommandLineArgs()`，不要用固定路径。
- 方法里抛异常会导致退出码非 0 但日志里只有堆栈——先读堆栈第一段。

## 测试（Unity Test Framework）

```powershell
& "<UnityEditor>\Unity.exe" -batchmode -projectPath "<项目>" `
  -runTests -testPlatform EditMode -testResults "<results.xml>"
```

- 先 EditMode（纯逻辑），再 PlayMode（运行期行为）；PlayMode 需要能进播放模式。
- 结果读 `results.xml`（NUnit 格式），失败用例与堆栈在这里，不要只看退出码。
- 测试程序集需要 `testables` 或 `UnityEngine.TestRunner`/`UnityEditor.TestRunner` 依赖，缺依赖时 `-runTests` 会"通过但 0 个用例"——检查 results.xml 的 `testcasecount`。
- 测试里的时间：用 `Time.timeScale` 或手动 tick 驱动，不要真 `WaitForSeconds` 等墙钟。

## 构建

- 用 `-executeMethod` 调项目自己的构建脚本（`BuildPipeline.BuildPlayer`），目标平台用 `-buildTarget`（如 `StandaloneWindows64`）。
- 构建参数显式给：`BuildOptions.None`、场景列表、产物路径；不要依赖"构建窗口里的设置"。
- 产物路径以构建脚本为准；没有构建脚本就先写一个最小 Editor 脚本，再接入。
- 构建后至少启动产物一次，确认场景与资源加载。
- 涉及 IL2CPP/Strip 时，注意反射与序列化被裁剪：新增类型先跑一次产物验证。

## 权限与沙箱

- Unity 会写 `%LOCALAPPDATA%\Unity`、`%APPDATA%\UnityHub` 与许可证缓存；命令因写权限失败时，切到完全访问权限重跑，不要改引擎设置绕过。

## 工程纪律

- 序列化保持 Force Text（`ProjectSettings/EditorSettings.asset`）；场景/预制体优先用编辑器脚本或小范围 YAML 修改，不要整文件重写。
- 改公共脚本 API 前先搜引用；`asmdef` 边界要遵守，别把运行时逻辑塞进 Editor 程序集。
- 不删用户场景、预制体、美术与 `.meta`；需要清理先进版本库或问用户。
- 二进制资产（贴图/模型/音频）用 Git LFS 管理，`.gitattributes` 里显式列类型，别把 GB 级资产塞进普通 blob。

## 静默运行

窗口可见性规则统一见 `game-run-visibility`（静默模式下启动编辑器/产物后要立刻移出可视区）。

## 输入与架构（写玩法前）

- 输入用 Input System 的 Action（`InputAction`/`InputActionAsset`），代码里只绑定动作名，不写 `KeyCode`。
- 角色/敌人行为按 `gameplay-architecture` 落地（`IState` + 单一 `ChangeState`），`Animator` 的 `StateMachineBehaviour` 只做表现。
- 存档按 `gameplay-systems`：`Application.persistentDataPath` + 版本号 + 原子写。

## 验证清单

- [ ] 批处理编译无 error（日志确认，不是只看退出码）
- [ ] 相关测试通过，且 `results.xml` 的用例数不为 0
- [ ] 构建成功且产物能启动（涉及发布时）
- [ ] 场景/预制体改动在编辑器里打开无丢失引用