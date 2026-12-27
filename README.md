# Engine Config Lite（发动机配置 Lite）

本仓库**只包含一个 MGU Store 应用**：`exhaust_lite`（显示名 **发动机配置 Lite**），面向
BMW iDrive 7 / MGU。它由
[cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) 的
**Engine Config** 改造而来，只保留排气阀门的纯文字控制。

## 改造内容

- **原生文字界面**：只用宝马 HMI 的列表、文本、按钮和下拉框。没有图片、没有动画，
  不依赖 `idrive7-renderd` GPU 渲染器或 `mgu-inputgate` 控制器门控。
- **随车机自动启动**：`autostart: true`（构建生成的 `mguAppStartType: "autostart"`），
  在后台监听驾驶模式和排气阀保护逻辑；界面不会自动弹出。
- **只保留四个动作**：打开阀门、关闭阀门、原厂控制、模式控制。
- **删除**：其他全部应用（Doom、Redline、eDrive、Service 等）、调校功能（BM3 / MHD 的
  发动机程序、回火、Active Sound、Max Cooling）、xDrive、方向盘快捷键、PIN、主题/布局/渲染器设置。
- 保留的安全设置：`实车控制`（默认关闭，仅模拟）、`保持打开/关闭`、关闭时高转速交回原厂。

完整说明和安装步骤见 [`EXHAUST_LITE.md`](EXHAUST_LITE.md)；应用源码在
[`apps/exhaust_lite/`](apps/exhaust_lite/)。

## 在 MGU Store 安装

1. MGU Store → **Settings / Sources → Add source**。
2. 添加 `kennn727/idrive7-apps`，选择 **Branch → main**（源码树源，不是 Releases）。
3. 安装 **发动机配置 Lite**。安装时不会要求 GPU 渲染器或控制器门控。
4. 首次打开后，把 `实车控制` 改成 `开启（实际控制排气阀门）`。默认关闭时只模拟，
   不会操作真实阀门；开启后会保存。

## 运行所需文件（保留）

MGU Store 从本仓库源码树构建应用时使用：

- `apps/exhaust_lite/`：应用源码；
- `kit/runtime/`、`kit/platform/`、`kit/localization/`：共享运行库、平台权限模板和多语言/字体数据；
- `kit/tools/build.py`、`pack_data.py`、`localize.py`、`locale-revisions.json`、`oapgen/`、`make_icon.js`：构建和图标生成；
- `mgu-repo.json`：只列出这个应用的仓库树配置。

构建依赖的 **Python（`mgu-python`）、`mgu-deploy` 和车机自己的 `oap-sdk` donor** 由
MGU Store / 车机提供，不在本仓库里；`oap-sdk` 是宝马受版权保护的代码，不能提交到仓库。

本应用不使用、也不需要额外安装 GPU 渲染器、控制器门控、Cluster renderer、Python 之外的原生插件。
仓库中不再保留其他应用的源码及它们的渲染/游戏资源。

## 验证

```sh
node kit/tools/test_exhaust_lite.js
```

本地已通过 12 项测试，并用原项目的 `kit/tools/build.py` 做过构建验证。测试覆盖：清单只有四个动作、
无 canvas/渲染依赖、`autostart` 后台运行、驾驶模式跟随、UI 文本、DME 重扫等。

**没有在真实车辆上安装验证。** 请先保持 `实车控制` 关闭确认菜单正常，再在驻车、稳定供电时开启实车控制测试。

## 许可与声明

MIT，见 [`LICENSE`](LICENSE)。非官方爱好者项目，与 BMW 无关。原项目：
<https://github.com/cauliflowermossgrape/idrive7-apps>。
