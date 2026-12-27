# 发动机配置 Lite（Engine Config Lite）

从 [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的
**Engine Config**（`apps/live_adjustments`）精简而来，面向 **BMW iDrive 7 / MGU** 的纯文字排气阀门控制。

## 与 Engine Config 的区别

- **没有 canvas、图片或动画**：使用宝马 HMI 的原生菜单、文本和按钮，不连接 `mgu-render` /
  `idrive7-renderd`，也不需要 `mgu-inputgate` 和前端的 `mgu-renderd`。
- **随车机启动**：`app.json` 中 `autostart: true`，即 `package.json` 的
  `mguAppStartType: "autostart"`。MainApp 在车机启动时拉起后台控制逻辑；即使没有打开过页面，
  “模式控制”也可以工作。**它不会自动弹出界面**；要改选择时仍从应用列表点开它。
- **只保留四个选项**：
  - 打开阀门（OPEN）
  - 关闭阀门（CLOSED）
  - 原厂控制（OEM）
  - 模式控制（跟随驾驶模式：Sport 打开；Comfort / Adaptive 原厂；Eco Pro 关闭）
- 删除了 BM3 / MHD 调校功能（发动机程序、回火、Active Sound、Max Cooling）、xDrive、
  方向盘 Cancel 快捷键、PIN、主题/布局/渲染器设置和图片。

控制逻辑复用原项目的 `controller.js`、`auto.js`、`adapters.js`、`real_adapters.js` 和
`diaglink.js` 的排气阀门部分，保留原厂的电调排气阀 UDS 任务（DME 地址 0x12；`2F 60FD`）。

## 使用

1. 在 MGU Store 中添加本仓库为来源（仓库树）；在列表中找到 **发动机配置 Lite** 并安装。
2. 安装不会要求 GPU 渲染器、控制器门控或其他原生程序。
3. 首次使用先打开应用，在页面下方把 **实车控制** 改成
   `开启（实际控制排气阀门）`。它默认是 `关闭（仅模拟，安全）`：这时按四个选项只会模拟，
   不会向车发送任何控制命令。
4. 之后可回到桌面；应用仍在后台运行。车机下次启动时也会自动运行。

### 保留的安全设置

| 设置 | 默认 | 作用 |
| --- | --- | --- |
| 实车控制 | 关闭 | 总开关。关闭 = 仅模拟，绝不影响真实阀门。 |
| 保持打开/关闭 | 每 15 秒重发 | DME 约 20 秒会收回测试仪控制；开启后按 15 秒（或 5 秒）重发打开/关闭。 |
| 关闭阀门：超过此转速交回原厂 | 4,000 rpm | 关闭状态下超过该转速时暂停关闭并交回原厂；降到上限以下 500 rpm 时恢复。没有有效转速信号时也不会硬保持关闭。 |

“模式控制”的选择保存在设置里，车机/应用重启后仍在；手动按“打开阀门”或“关闭阀门”不会跨重启保存，
这样下一次启动不会在冷车时自动强制打开（与原 Engine Config 一致）。车机启动但还没等到驾驶模式信号时，
状态文字会显示“等待驾驶模式信号…”。

## 安装与源码

- 应用 id：`exhaust_lite`，`mguHmi: ["ID7"]`，`loggingId: OAA6`。
- 只修改/新增了 `apps/exhaust_lite/`；没有改上游原有应用。MGU Store 的仓库树
  (`mgu-repo.json` 的 `apps/*`) 会自动发现它。
- 构建沿用原仓库的 `kit/tools/build.py`（在车机上由 MGU Store 构建）。需要从车机已有的
  BMW `oap-sdk` donor 构建，和原项目相同。
- 该应用没有声明 `requires`，所以安装时不会拉取 `idrive7-renderd` 或 `mgu-inputgate`。

## 声明

这是一个非官方的爱好者项目，与 BMW、MHD、BM3 等无关。修改自己的车机有风险，请自行承担。
建议先在驻车、发动机点火的状态确认能读回排气阀状态，再开启“实车控制”。原项目及其衍生部分遵循
[上游 MIT 许可](https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/LICENSE)。
