---
name: game-unreal
description: Unreal 工作流：Build.bat 编译、UnrealEditor-Cmd 与 Automation 测试、RunUAT BuildCookRun 打包、蓝图与 C++ 取舍、DDC 与资产约定；项目含 *.uproject 时加载。
whenToUse: 项目有 *.uproject、Source/*.Target.cs、Config/ 与 Content/，需要编译 C++、跑自动化测试、cook/打包或改资产时。
---

# Unreal Engine 工作流

## 识别与结构

- 版本：`<项目>.uproject` 的 `EngineAssociation`；引擎根目录通常在 `UE_ROOT` 环境变量或 `C:\Program Files\Epic Games\UE_<版本>`。
- 结构：`Source/`（C++ 模块与 `*.Target.cs` / `*.Build.cs`）、`Config/*.ini`、`Content/`（资产）、`Plugins/*.uplugin`。
- 资产是二进制：`.uasset`、`.umap` 不要手改；蓝图逻辑不可 diff，便于评审的改动优先 C++、数据表与 `Config/*.ini`。
- 生成物不进版本库：`Binaries/`、`Intermediate/`、`Saved/`、`DerivedDataCache/`。

## 编译

```powershell
& "<Engine>\Engine\Build\BatchFiles\Build.bat" <Target> Win64 Development `
  -project="<项目>\<项目>.uproject" -waitmutex
```

- 失败先读编译输出；`-waitmutex` 避免并行实例互锁。
- 改 C++ 头文件后需要完整重建，不要只靠 Live Coding 验证发布行为（Live Coding 不重载 `UCLASS` 布局）。
- 首次编译会生成 `Intermediate/Build` 与 DDC，很慢；用后台作业跑，别让前台超时。

## 运行与自动化测试

```powershell
& "<Engine>\Engine\Binaries\Win64\UnrealEditor-Cmd.exe" "<项目>.uproject" `
  -run=<Commandlet> -unattended -nullrhi -log
```

- 自动化测试：`-ExecCmds="Automation RunTests <Filter>; Quit"`、`-testexit="Automation Test Queue Empty"`；结果与日志在 `Saved/Automation/`、`Saved/Logs/`。
- `-nullrhi` 跳过渲染，适合逻辑测试；渲染/画面问题必须在真实运行里看。
- `-unattended` 下任何模态对话框都会挂住进程：会弹对话框的错误（缺插件、缺地图）先看 `-log` 输出再重试。
- 编辑器内自定义命令用 `-ExecCmds="<Cmd>; Quit"`，或写成 `UCommandlet`。

## 打包（BuildCookRun）

```powershell
& "<Engine>\Engine\Build\BatchFiles\RunUAT.bat" BuildCookRun `
  -project="<项目>.uproject" -noP4 -platform=Win64 -clientconfig=Development `
  -build -cook -stage -pak -archive -archivedirectory="<产物目录>"
```

- 需要已安装引擎与 DDC；首次 cook 很慢，用后台作业跑。
- **DDC 不要共享/伪造**：不同机器与不同引擎版本的 DDC 混用会导致 cook 出诡异错误，删掉 `DerivedDataCache` 重跑比省时间划算。
- 改资产后至少 cook 一次，确认引用完整；cook/pak 失败会指出缺失资源。
- 发布配置（Shipping）要单独跑一次：`-clientconfig=Shipping`，Development 通过不等于 Shipping 通过。

## 蓝图与 C++ 取舍

- 玩法规则、会被网络复制、性能敏感、多人协作容易冲突的部分：写 C++。
- 快速迭代的表现层（特效、UI 动画、关卡摆放）：蓝图更划算。
- 蓝图资产无法 review diff：把"规则"从蓝图里挪到数据表/C++，蓝图只留调用。
- 改公共 C++ 接口（`UCLASS` 反射宏、`UPROPERTY` 类型）会破坏蓝图/资产引用：改之前搜 `.uasset` 依赖或先跑一次 cook 看缺失。

## 权限与沙箱

- UAT/编辑器会写 `%LOCALAPPDATA%\UnrealEngine`、DDC 与派生数据；权限失败时切完全访问权限重跑，不要伪造或复用别人的缓存。

## 工程纪律

- 改公共 C++ 接口前搜引用；模块依赖写进 `.Build.cs`，不要靠 include 路径硬凑。
- 蓝图/资产改动尽量集中并且说明意图；避免整包重存产生海量二进制 diff。
- 不删用户的 `Content/` 资产与 `.umap`；清理先问。
- 二进制资产用 Git LFS（`*.uasset`、`*.umap`），在 `.gitattributes` 里显式声明。

## 静默运行

窗口可见性规则统一见 `game-run-visibility`（`UnrealEditor` 启动后要移出可视区；`-nullrhi` 的测试不弹窗就不必处理）。

## 输入与架构（写玩法前）

- 输入用 Enhanced Input：`InputAction` + `InputMappingContext`，代码里只绑定动作名。
- 角色/敌人行为按 `gameplay-architecture`：优先 StateTree 或自定义 FSM 组件，状态枚举用 `enum class` 显式列全分支。
- 存档按 `gameplay-systems`：`USaveGame` 也要带版本号与迁移。

## 验证清单

- [ ] 编译通过（Build.bat 退出码与输出）
- [ ] 自动化测试通过（Saved/Automation 结果）
- [ ] cook/pak 成功且产物能启动（涉及发布时）
- [ ] 资产改动后无丢失引用（cook 无缺失资源报错）
- [ ] Shipping 配置单独验证过（涉及发布时）