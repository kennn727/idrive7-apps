# Engine Config Lite（排气阀门纯文字版）

本仓库是 [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的 fork，新增一个独立的
MGU Store 应用：**发动机配置 Lite**（`exhaust_lite`）。

它来自原项目的 **Engine Config**（`apps/live_adjustments`），只保留了排气阀门控制和必需的硬件保护。

## 改造内容

| 原 Engine Config | Engine Config Lite |
| --- | --- |
| 自绘 canvas 画面，依赖 `idrive7-renderd` GPU 渲染器和 `mgu-inputgate` | 只用宝马 HMI 原生菜单、文本、按钮和下拉框；**不依赖渲染器** |
| 需手动点击应用 | **`autostart: true`**，随车机启动在后台运行；打开驾驶模式后会自动跟随 |
| 打开 / 关闭 / OEM / Drive mode + 调校 / xDrive / 方向盘快捷键等 | **只有四个动作：打开阀门、关闭阀门、原厂控制、模式控制** |
| 主题、布局、渲染器、演示数据、PIN 等设置 | 移除；只留下“实车控制、保持间隔、关闭高转速保护”三个安全设置 |

控制逻辑复用原项目的 `controller.js` / `auto.js`（MIT），但只合成原厂电调排气阀的控制路径。

## 在 MGU Store 安装

1. 打开 MGU Store → **Settings / Sources → Add source**。
2. 添加 `kennn727/idrive7-apps`，来源选择 **Branch → main**（这是源码树源，不是 Release 包）。
3. 在应用列表中找到 **发动机配置 Lite** 并安装。安装时**不会**再要求安装 GPU 渲染器或控制器门控。
4. 首次打开应用，在页面下方把 `实车控制` 改成 `开启（实际控制排气阀门）`。
   默认是关闭（只模拟，不操作车辆）。这个选择会保存。
5. 完成设置后可回到主界面；关闭应用页面后它仍在后台工作，车机下次启动时也会自动启动。
   **auto-start 是后台启动，屏幕不会自动弹出应用页面。**

## 四个选项

- **打开阀门**：请求 DME 打开排气阀门；按“保持”设置每 15 秒（或 5 秒）重发。
- **关闭阀门**：请求关闭；默认超过 4,000 rpm 时暂停关闭并交回原厂，降到 3,500 rpm 以下恢复。
  没有有效转速信号时不会强行保持关闭。
- **原厂控制**：把阀门交回 DME 的原厂策略。
- **模式控制**：跟随驾驶模式（Sport 打开，Comfort / Adaptive 原厂，Eco Pro 关闭）。
  这个选择保存在设置中，下次车机启动后仍会继续。

手动“打开/关闭”不跨车机重启保存（与原 Engine Config 一致）：重启后应用默认等待你重新选择，
不会在冷启动时擅自强制打开阀门。若要每次上车自动保持打开，需要额外改代码，目前没有这样做。

## 测试与限制

- `kit/tools/test_exhaust_lite.js`：12 项测试通过（清单、原生菜单、无渲染路径、后台自启动、驾驶模式跟随、
  Drive 模式竞态、UI 文本、DME 重扫等）。
- 原项目 `test_live_adjustments_exhaust.js` 中 AutoFlap 与排气阀 Controller 的 45 项测试在 Lite 模块上通过。
- 用原仓库 `kit/tools/build.py` 做过本地构建验证：生成 `EXHAUST_LITE` 的菜单/按钮/下拉框资源，
  `package.json` 的 `mguAppStartType` 为 `autostart`，无 `idrive7-renderd` / `mgu-inputgate` 依赖。
- **没有在真实车辆上安装验证**：车机上的最终构建和实车执行仍需你安装后自行确认。请先保持
  “实车控制”关闭，确认应用与菜单正常后再开启。

详细说明见 [`apps/exhaust_lite/README.md`](apps/exhaust_lite/README.md)。

## 安全声明

非官方爱好者项目，与 BMW 无关。修改车机有风险；建议驻车并保持稳定供电时测试。排气阀门写入的是原项目
已确认的宝马 DME UDS 任务（`2F 60FD`），但不同车型/发动机固件的可用性仍以实车为准。

原项目及修改部分遵循上游 MIT 许可。
