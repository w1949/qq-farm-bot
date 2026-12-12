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

列出全部历史版本，不做截断；带链接的行表示该版本 Release 仍在，纯版本号表示该版 Release 已清理。

| 版本 | 更新时间 | 大小 | MD5 | 主要变化 |
| --- | --- | --- | --- | --- |
| [202612121433](https://github.com/w1949/qq-farm-bot/releases/tag/v202612121433) | 2026-12-12 | 226,784,126 字节 | `b3007a01a1b37080a0a1abde0e2278cb` | 旅行协议与自动化测试补强。 |
| [202612112234](https://github.com/w1949/qq-farm-bot/releases/tag/v202612112234) | 2026-12-11 | 226,706,921 字节 | `68c558333debe91ab1ccfebcc7fe7b63` | 川蜀纪行活动页补齐素材与三个标签页（地图、回忆、行程），地图与城市详情有了本地资源，不再依赖在线加载。 |
| [202612102233](https://github.com/w1949/qq-farm-bot/releases/tag/v202612102233) | 2026-12-10 | 194,234,045 字节 | `9d26993a441600c56bed986093ffe329` | 节令缺失名称时显示「季度 1 / 季度 2」这类占位，不再出现空白标题。 |
| [202612091437](https://github.com/w1949/qq-farm-bot/releases/tag/v202612091437) | 2026-12-09 | 194,209,879 字节 | `d6eff96c29feee48e9401f676f093744` | 顺带修好自动刷新 Code 开关的持久化，重启后保持原设置。 |
| [202612081437](https://github.com/w1949/qq-farm-bot/releases/tag/v202612081437) | 2026-12-08 | 194,205,570 字节 | `ed5f5273c8f94f22f62b1b2534b8f1d1` | 牧场侧栏「更新公告」入口保留，牧场内可查看公告。 |
| [202612072234](https://github.com/w1949/qq-farm-bot/releases/tag/v202612072234) | 2026-12-07 | 194,199,727 字节 | `4ad91f8bd636065c955c18738f892e14` | 亲密好友自动互动：新增自动送花/自动领奖逻辑，可在设置页单独开关。 |
| [202612052233](https://github.com/w1949/qq-farm-bot/releases/tag/v202612052233) | 2026-12-05 | 194,191,991 字节 | `8ab4aa974334a1510d8707ec461b1f2b` | 亲密好友关系类型按客户端配置表修正为「1 恋人 / 2 姐妹 / 3 兄弟 / 4 农友」，建立关系时不再选错类型。 |
| [202612042231](https://github.com/w1949/qq-farm-bot/releases/tag/v202612042231) | 2026-12-04 | 165,997,775 字节 | `de6aaa7b7a383d51c56790601d7fd70c` | 自有功能全部保留：内置抓包自动填 Code、掉线清旧 Code 并写回新 Code、账号定时启停、NapCat 免扫码补 Code、自动更新。 |
| [202612031436](https://github.com/w1949/qq-farm-bot/releases/tag/v202612031436) | 2026-12-03 | 161,985,621 字节 | `b8fe50c8e2d7aaad9640b93dbaf7f7fd` | 面板顶部显示的版本号与本次发布日期统一，不再出现「面板版本与下载版本对不上」。 |
| [202612021439](https://github.com/w1949/qq-farm-bot/releases/tag/v202612021439) | 2026-12-02 | 159,319,129 字节 | `9ba7705c994873d025c1270539d610e0` | 设置页新增「游戏资源同步」面板，可从官方源拉取最新植物/物品/图鉴/图标配置并热重载；自动更新安装报错（apply-update.vbs 80070002）修复延续，替换失败会在面板提示并重启旧版本。 |
| [202612012327](https://github.com/w1949/qq-farm-bot/releases/tag/v202612012327) | 2026-12-01 | 159,020,562 字节 | `e08ce05a45efe7ec283d3d5f130462ad` | 公告内容恢复原有读取方式：随更新清单一起下发，不再额外内置副本、也不再写本地缓存文件。 |
| [202611252236](https://github.com/w1949/qq-farm-bot/releases/tag/v202611252236) | 2026-11-25 | 114,278,937 字节 | `611842e5484655b72347d6d69ad0e5c4` | **11-25 当日汇总**：面板去掉原项目仓库信息（侧栏/设置/登录改指发布页）；修设置页 ReferenceError、版本卡空白、公告图标缺失；公告正文 Markdown 渲染；Web/Core 版本号统一；修换图标闪退；新图标 + 科技感 UI |
| [202611242205](https://github.com/w1949/qq-farm-bot/releases/tag/v202611242205) | 2026-11-24 | 113,304,505 字节 | `42db7cdc50debd5322f3a34720306d2b` | **11-24 当日汇总**：新增独立「更新公告」页 + 弹窗；微信与 QQ 掉线统一清旧 Code；修复抓包新 Code 不覆盖旧 Code；更新包多线程分块断点续传；移除内置系统更新与回滚 |
| [20261123.1](https://github.com/w1949/qq-farm-bot/releases/tag/v20261123.1) | 2026-11-23 | 116,178,490 字节 | `f6c171197d78825609394a5163a2138a` | 代码基线更新后重新打包 |
