import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * 版本与自动更新接口。
 *
 * - GET  /api/update/status   当前版本、更新配置、上次检查结果
 * - POST /api/update/config   仅保存「有新版时自动安装」开关（更新清单地址为内置常量，不接受修改）
 * - POST /api/update/check    立即检查更新
 * - POST /api/update/apply    下载并安装（仅 Windows 打包版）
 */

const { createAuthRequired, handleApiError } = require('./middleware');
const autoUpdate = require('../../services/auto-update');

function mountUpdateRoutes(app: Application, ctx: AdminContext): void {
    const authRequired = createAuthRequired(ctx);

    app.get('/api/update/status', authRequired, (_req: Request, res: Response) => {
        try {
            res.json({ ok: true, data: autoUpdate.getState() });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/update/config', authRequired, (req: Request, res: Response) => {
        try {
            const body: any = req.body || {};
            const config: any = autoUpdate.writeConfig(body);
            res.json({ ok: true, data: config });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/update/check', authRequired, async (_req: Request, res: Response) => {
        try {
            const data: any = await autoUpdate.checkForUpdate();
            res.json({ ok: true, data });
        } catch (e: any) {
            const message: string = e && e.message ? e.message : '检查更新失败';
            res.status(400).json({ ok: false, error: message });
        }
    });

    app.post('/api/update/apply', authRequired, (req: Request, res: Response) => {
        try {
            const current: any = autoUpdate.getState();
            if (!current.canInstall) {
                const message: string = current.platform === 'win32'
                    ? '只有打包后的 exe 才能自动替换'
                    : '自动替换 exe 仅支持 Windows 打包版';
                res.status(400).json({ ok: false, error: message });
                return;
            }
            if (current.downloading) {
                res.json({ ok: true, data: { downloading: true, progress: current.progress } });
                return;
            }
            if (!current.remote || !current.remote.hasUpdate) {
                res.status(400).json({ ok: false, error: '请先检查更新' });
                return;
            }
            // 下载可能持续几分钟，立即返回，前端通过 /api/update/status 轮询进度。
            void Promise.resolve()
                .then(() => autoUpdate.applyUpdate())
                .catch(() => { /* 错误写入 state.lastError，由前端展示 */ });
            res.json({ ok: true, data: { started: true, version: current.remote.version } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });
}

module.exports = { mountUpdateRoutes };
