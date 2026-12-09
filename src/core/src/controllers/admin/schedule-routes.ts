import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * 账号定时启停配置接口。
 *
 * - GET  /api/run-schedule          读取当前账号（x-account-id）的运行时段
 * - POST /api/run-schedule          保存当前账号运行时段 { enabled, start, stop }
 * - POST /api/run-schedule/apply-all 把当前账号时段复制到所有账号
 * - GET  /api/run-schedule/all      列出全部账号的时段配置
 */

const { createAuthRequired, getAccId, handleApiError } = require('./middleware');
const store = require('../../models/store');
const {
    getRunSchedule,
    setRunSchedule,
    listRunSchedules,
    isWithinWindow,
    minutesUntilNextSwitch,
    describeSchedule,
} = require('../../services/run-schedule');

function statePayload(schedule: any, ids: string[]): any {
    const now = new Date();
    return {
        ...schedule,
        inWindow: schedule.enabled ? isWithinWindow(now, schedule) : true,
        minutesUntilNextSwitch: schedule.enabled ? minutesUntilNextSwitch(now, schedule) : -1,
        summary: describeSchedule(schedule),
        runningAccountIds: ids,
    };
}

function mountRunScheduleRoutes(app: Application, ctx: AdminContext): void {
    const authRequired = createAuthRequired(ctx);

    app.get('/api/run-schedule', authRequired, (req: Request, res: Response) => {
        try {
            const id = getAccId(ctx, req);
            if (!id) return res.status(400).json({ ok: false, error: '缺少账号 ID' });
            const runningIds = (store.getAccounts().accounts || [])
                .filter((acc: any) => ctx.provider.isAccountRunning(String(acc.id)))
                .map((acc: any) => String(acc.id));
            const schedule = getRunSchedule(id);
            res.json({ ok: true, data: statePayload(schedule, runningIds) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/run-schedule', authRequired, (req: Request, res: Response) => {
        try {
            const id = getAccId(ctx, req);
            if (!id) return res.status(400).json({ ok: false, error: '缺少账号 ID' });
            const body = req.body || {};
            const schedule = setRunSchedule(id, {
                enabled: body.enabled === true,
                start: body.start,
                stop: body.stop,
            });
            const account = (store.getAccounts().accounts || []).find((acc: any) => String(acc.id) === id);
            if (ctx.provider.addAccountLog) {
                ctx.provider.addAccountLog(
                    'run_schedule',
                    `账号 ${(account && account.name) || id} 运行时段：${describeSchedule(schedule)}`,
                    id,
                    (account && account.name) || '',
                );
            }
            res.json({ ok: true, data: statePayload(schedule, []) });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.get('/api/run-schedule/all', authRequired, (_req: Request, res: Response) => {
        try {
            res.json({ ok: true, data: { items: listRunSchedules() } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });

    app.post('/api/run-schedule/apply-all', authRequired, (req: Request, res: Response) => {
        try {
            const id = getAccId(ctx, req);
            if (!id) return res.status(400).json({ ok: false, error: '缺少账号 ID' });
            const schedule = getRunSchedule(id);
            const accounts = (store.getAccounts().accounts || []);
            for (const acc of accounts) setRunSchedule(String(acc.id), schedule);
            if (ctx.provider.addAccountLog) {
                ctx.provider.addAccountLog('run_schedule', `已将运行时段应用到全部 ${accounts.length} 个账号`, id, '', schedule);
            }
            res.json({ ok: true, data: { applied: accounts.length, schedule } });
        } catch (e: any) {
            handleApiError(res, e);
        }
    });
}

module.exports = { mountRunScheduleRoutes };
