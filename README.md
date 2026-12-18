# qq-farm-bot Windows 单文件版

Windows x64 单文件 exe，内置抓包填 Code、账号定时启停和自动更新，双击即用，不需要装 Node 或配置环境。
本仓库只放发布产物：代码基线更新后重新打包、移植自有功能并发布，同时刷新固定更新清单。

## 下载

- 最新版：打开 [Releases 最新](https://github.com/w1949/qq-farm-bot/releases/latest)，下载里面的 `.exe` 即可
- 固定更新清单（客户端内置，无需填写、不可修改）：
  `https://github.com/w1949/qq-farm-bot/releases/download/manifest/latest.json`

> exe 是控制台子系统，双击会带一个终端窗口，关掉窗口程序就退出，属正常现象。

## 安装与使用

1. 双击 exe 启动，等 20–30 秒加载配置表，浏览器打开面板 `http://127.0.0.1:3007`。
2. 首次登录：账号 `admin`，密码 `admin`。
3. 「账号管理」→ 添加账号，两种方式任选：
   - **输入 Code**：QQ / 微信里打开农场小游戏，30 秒内复制启动参数里的 `code=`，粘进面板。
   - **本机抓包自动填（推荐）**：面板「抓包」卡片点开启代理 → 按提示装本地 CA 证书 → 在 QQ 或微信里重进小游戏 → Code 自动抓取并写入账号。QQ 与微信共用同一套代理和证书，按 `platform` 自动区分，微信账号会顺带填入 `openID`。
4. 「定时启停」按账号设置允许在线时段，避免整夜挂机。
5. 「版本与更新」：点「检查发布版」→ 有新版先显示更新内容 → 点「下载并安装」，面板显示进度和剩余时间，安装不弹黑窗。

## 自带功能

- 内置 MITM 抓包，自动填入 QQ / 微信 Code（按平台区分，微信同时回填 openID）
- 掉线处理：清除失效旧 Code，抓到新 Code 后写回账号
- 账号定时启停：只在设定时段内自动登录
- NapCat 插件免扫码补 Code
- 自动更新：面板一键检查 / 下载 / 安装，更新源内置，下载进度 + 剩余时间，安装无黑窗
- 每个版本附更新内容说明（Release 正文、清单 `notes`、面板「版本与更新」卡片均可见）

## 源码

完整源码在本仓库 [`src/`](src/) 目录，含前端 `web/`、后端 `core/`、共享 `packages/`，以及本项目的自有功能改动（抓包填 Code、掉线补 Code、定时启停、自动更新）。

### 从源码构建

需要 Node.js 18+ 与 pnpm 8+：

```bash
cd src
pnpm install --no-frozen-lockfile
pnpm -C packages/session-contract build
pnpm -C web build
pnpm -C core build:win      # 产物：core/dist/bin/qq-farm-bot.exe
```

`web build` 会把游戏配置与阶段贴图同步到 `web/dist/game-config/`；`build:win` 生成单文件 exe（控制台子系统，带终端窗口）。不想构建就直接用上面的 Release exe。

### 源码目录约定

- 运行期数据在 `src/core/data/`（账号、日志、抓包缓存），不入库，首次启动自动生成。
- 构建产物 `core/dist`、`web/dist`、依赖 `node_modules` 均不入库。

## 常见问题

- **连接被拒绝 `code=400`**：Code 已失效或平台参数不对，重新抓一次新鲜 Code；微信账号需带 openID（已自动写入）。
- **微信扫码登录报 `WeChat OAuth callback did not provide accesstoken`**：腾讯侧接口行为变化，客户端已做多来源兜底，仍失败请改用「输入 Code / 本机抓包」。
- **NapCat 与桌面 QQ 同号**：不能同时在线，会互踢，二者选一。
- **更新后配置丢失**：配置在 exe 同目录 `data/` 下，替换 exe 不影响，重装时不要删这个目录。

## 版本更新记录

以下为最近 10 个版本；历史版本在 Releases 页全部保留（带链接的行表示该版 Release 可直接打开）。

| 版本 | 更新时间 | 大小 | MD5 | 主要变化 |
| --- | --- | --- | --- | --- |
| [202612190632](https://github.com/w1949/qq-farm-bot/releases/tag/v202612190632) | 2026-12-19 | 232,866,826 字节 | `2dc65c81c3588e4db3ab1c2cb5e66899` | 修复稀有商店广告刷新后购买参数报错：`source` 跟随货架 `status`。 |
| [202612182234](https://github.com/w1949/qq-farm-bot/releases/tag/v202612182234) | 2026-12-18 | 232,863,041 字节 | `b0d24ceae1a4b9c20c80426bda7c41cf` | 完善牧场培育所、装扮与闪耀图鉴，修复文创藏品激活状态。 |
| [202612172245](https://github.com/w1949/qq-farm-bot/releases/tag/v202612172245) | 2026-12-17 | 225,697,713 字节 | `f760620a466de5ab07d1c5d44cc8a1d4` | 修复 iOS 16 上图鉴卡片高度被异常拉高的问题。 |
| [202612152237](https://github.com/w1949/qq-farm-bot/releases/tag/v202612152237) | 2026-12-15 | 226,861,767 字节 | `e595ff315ccfcd0e0041ad240c904ec7` | 微信扫码登录重做：应用宝 / 腾讯手游助手统一渠道抽象，接入雷电模拟器；补齐设备身份 Cookie 与 guid 注册链路，修复回调 403 / -107 |
| [202612142233](https://github.com/w1949/qq-farm-bot/releases/tag/v202612142233) | 2026-12-14 | 226,839,546 字节 | `f070684e9942edb21832ba04bbf8b98e` | 宠物旅行自动化请求改为更贴近真实操作的节奏与参数，降低被判定异常的概率 |
| [202612132235](https://github.com/w1949/qq-farm-bot/releases/tag/v202612132235) | 2026-12-13 | 226,744,393 字节 | `b58a84243011c603f328999ee457ca9e` | 宠物旅行页面交互优化，旅行面板与自动化设置表单的联动调整 |
| [202612122232](https://github.com/w1949/qq-farm-bot/releases/tag/v202612122232) | 2026-12-12 | 226,671,923 字节 | `b5305cad74db55eed5845430734252b5` | 出发、结算、邀请的判据改用时间与回读核实，修正行程序号误判；撞到 1049003 时自动补领游历结算后重发，不再卡在「出发失败」。 |
| [202612112234](https://github.com/w1949/qq-farm-bot/releases/tag/v202612112234) | 2026-12-11 | 226,706,921 字节 | `68c558333debe91ab1ccfebcc7fe7b63` | 川蜀纪行活动页补齐素材与三个标签页（地图、回忆、行程），地图与城市详情有了本地资源，不再依赖在线加载。 |
| [202612111440](https://github.com/w1949/qq-farm-bot/releases/tag/v202612111440) | 2026-12-11 | 194,562,493 字节 | `10799c5977b6224b174faa8455c139ce` | 活动中心新增「川蜀纪行 · 宠物旅行」玩法页面，可查看旅行状态、地图、攻略与通行证，支持出发放置道具、邀请好友同游、领取初始道具。 |
| [202612102233](https://github.com/w1949/qq-farm-bot/releases/tag/v202612102233) | 2026-12-10 | 194,234,045 字节 | `9d26993a441600c56bed986093ffe329` | 节令缺失名称时显示「季度 1 / 季度 2」这类占位，不再出现空白标题。 |
