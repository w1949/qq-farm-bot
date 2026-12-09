# 从源码构建

源码在本仓库 `src/` 目录，是完整的可构建项目（前端 `web/`、后端 `core/`、共享 `packages/`）。

## 环境

- Node.js 18+、pnpm 8+
- Windows 打包需要本机可用的 pkg 依赖（`core/node_modules/.bin/pkg`）

## 构建步骤

```bash
cd src
pnpm install --no-frozen-lockfile
pnpm -C packages/session-contract build
pnpm -C web build
pnpm -C core build:win      # 产物：core/dist/bin/qq-farm-bot.exe
```

`pnpm -C web build` 会把游戏配置与阶段贴图同步到 `web/dist/game-config/`；`build:win` 生成单文件 exe，控制台子系统（带终端窗口）。

## 运行已装好的程序

不需要构建，直接去 [Releases](https://github.com/w1949/qq-farm-bot/releases/latest) 下载 `.exe`，双击启动后浏览器打开 `http://127.0.0.1:3007`，默认账号密码 `admin` / `admin`。

## 说明

- `src/core/data/` 是运行期数据目录（账号、日志、抓包缓存），不入库，首次启动自动生成。
- `src/web/dist/`、`src/core/dist/` 为构建产物，不入库，按上面步骤构建。
