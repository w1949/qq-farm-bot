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
| [202612290853](https://github.com/w1949/qq-farm-bot/releases/tag/v202612290853) | 2026-12-29 | 248,469,878 字节 | `6245450b727c44e589e9bf389d9cee03` | **优先 IPv4 直连**：自己解析 A 记录后按 IPv4 直连并带正确的 SNI 主机名，绕开内置请求组件在这类网络下走 IPv6 或 DNS 被劫持导致的失败；系统解析拿不到地址时再用 DNS-over-HTTPS 查一次 A 记录，最后才退回普通请求与明文端口。 |
| [202612282334](https://github.com/w1949/qq-farm-bot/releases/tag/v202612282334) | 2026-12-28 | 248,449,257 字节 | `6879e8a283754c58c9caa60d4e817e4b` | 上游巡检已覆盖两个来源：构建基线有新提交照常打包；参考实现有新提交时输出增量清单（`tools/ref-diff.sh`），挑完移植后再出综合包。 |
| [202612272137](https://github.com/w1949/qq-farm-bot/releases/tag/v202612272137) | 2026-12-27 | 236,026,280 字节 | `ce0ee2242c873ad6af72e76e4b4641d0` | 修复受邀方行囊：接受同游时受邀方不再带上自己的行囊数据，避免服务端按错误行囊结算。 |
| [202612260634](https://github.com/w1949/qq-farm-bot/releases/tag/v202612260634) | 2026-12-26 | 236,016,352 字节 | `23c8ef20db8f77d53e8e482d78423774` | 补充藏品配置合并逻辑的单元测试（新增用例），覆盖「旧配置 + 新配置」叠加场景。 |
| [202612252159](https://github.com/w1949/qq-farm-bot/releases/tag/v202612252159) | 2026-12-25 | 236,014,625 字节 | `9edef7f341f4654735f19b09565b0254` | 修复「有福同享」分享链路：分享码生成与领取校验走新的协议字段，领取后能正确写入领取记录，不再出现分享后对方领不到的问题。 |
| [202612240953](https://github.com/w1949/qq-farm-bot/releases/tag/v202612240953) | 2026-12-24 | 233,245,734 字节 | `919ff2df2ae2aedc1dea821c510236f6` | 联动安全边界：会话代号（sessionEpoch）隔离上代消息，账号重启后旧消息立即作废；protectedGids 阻止小号反偷大号；成熟期硬前置判据，避免误点未成熟地块。 |
| [202612232137](https://github.com/w1949/qq-farm-bot/releases/tag/v202612232137) | 2026-12-23 | 233,174,251 字节 | `eb5cd1c2f3bd4bb4f37abeb2ed35bf1b` | 窄屏（手机/小窗口）下装扮页排版调整，光环行不再挤压重叠。 |
| [202612210933](https://github.com/w1949/qq-farm-bot/releases/tag/v202612210933) | 2026-12-21 | 232,925,666 字节 | `87d287acc63b524b8ad6a60ae1d81809` | 同步调整牧场背包面板与协议校验，补齐相关用例。 |
| [202612202135](https://github.com/w1949/qq-farm-bot/releases/tag/v202612202135) | 2026-12-20 | 232,871,487 字节 | `1db13d317f28ace8d0182e444b3d0408` | 微信扫码登录（应用宝通道）：补齐激活连接的总超时保护，避免长时间卡在「正在激活」，并补充连接相关的测试覆盖。 |
| [202612192231](https://github.com/w1949/qq-farm-bot/releases/tag/v202612192231) | 2026-12-19 | 232,898,064 字节 | `01e182a3cad204a4ad37094708084689` | 旅行自动邀请单个好友失败不再中断其余目标，继续完成剩余邀请。 |
