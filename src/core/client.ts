export {};
/**
 * 主程序 - 进程管理器
 * 负责启动 Web 面板，并管理多个 Bot 子进程
 */
const path = require('node:path');
const fs = require('node:fs');

// tsx/bun 直接跑 client.ts 时用 src，避免 stale dist 缺新路由。
// node client.js / 打包产物仍优先加载已编译的 dist。
const runningFromSource = /\.[cm]?tsx?$/.test(__filename);
const distDir = path.join(__dirname, 'dist');
const baseDir = !runningFromSource && fs.existsSync(distDir) ? './dist' : './src';

// 打包后 worker 由当前可执行文件以 --worker 模式启动
const isWorkerProcess: boolean = process.env.FARM_WORKER === '1';
if (isWorkerProcess) {
    require(`${baseDir}/core/worker`);
} else {
    const { randomUUID } = require('node:crypto');
    const { acquireExclusiveLock } = require('@qq-farm-bot/session-contract');
    const { getRuntimePaths } = require(`${baseDir}/config/runtime-paths`);
    const { runtimeDir } = getRuntimePaths();
    const instanceId = randomUUID();
    process.env.FARM_BACKEND_INSTANCE_ID = instanceId;
    const writer = acquireExclusiveLock(path.join(runtimeDir, 'backend-writer.lock'), {
        role: 'backend', instanceId, nonce: randomUUID(), releaseId: process.env.FARM_RELEASE_ID || 'dev',
    }, { childRegistryPath: path.join(runtimeDir, 'backend-children.json') });
    process.once('exit', () => writer.release());

    const {
        startAdminServer, stopAdminServer,
        emitRealtimeStatus,
        emitRealtimeLog,
        emitRealtimeAccountLog,
    } = require(`${baseDir}/controllers/admin`);
    const { createRuntimeEngine } = require(`${baseDir}/runtime/runtime-engine`);
    const { createModuleLogger } = require(`${baseDir}/services/logger`);
    const mainLogger = createModuleLogger('main');
    const runtimeEngine = createRuntimeEngine({
        processRef: process,
        mainEntryPath: __filename,
        startAdminServer,
        onStatusSync: (accountId: string, status: any) => {
            emitRealtimeStatus(accountId, status);
        },
        onLog: (entry: any, accountId?: string) => {
            // 确保日志条目包含 accountId
            if (accountId && entry) {
                entry.accountId = accountId;
            }
            emitRealtimeLog(entry);
        },
        onAccountLog: (entry: any) => {
            emitRealtimeAccountLog(entry);
        },
    });

    let closing = false;
    const shutdown = async (exitCode = 0) => {
        if (closing) return;
        closing = true;
        try { await Promise.all([stopAdminServer(), runtimeEngine.detachAllWorkers()]); }
        finally { process.exit(exitCode); }
    };
    process.once('SIGINT', () => { void shutdown(); });
    process.once('SIGTERM', () => { void shutdown(); });

    // 服务启动自动登录：默认开启，可用系统设置关闭。
    const store = require(`${baseDir}/models/store`);
    const savedSystemConfig = typeof store.getSystemConfig === 'function' ? store.getSystemConfig() : null;
    const autoStartAccounts = savedSystemConfig?.autoStartAccounts !== false;

    runtimeEngine.start({
        startAdminServer: true,
        autoStartAccounts,
    }).catch((err: any) => {
        mainLogger.error('runtime bootstrap failed', { error: err && err.message ? err.message : String(err) });
        void shutdown(1);
    });

    // 自动更新：配置了清单地址才联网，默认 6 小时检查一次。
    try {
        require(`${baseDir}/services/auto-update`).startAutoUpdateLoop();
    } catch (err: any) {
        mainLogger.warn('auto update loop not started', { error: err && err.message ? err.message : String(err) });
    }

    // 打包后的 Windows exe 双击启动时把面板拉起来，避免用户还要手动输地址。
    if (process.platform === 'win32' && !process.env.FARM_NO_OPEN_PANEL) {
        const port = process.env.ADMIN_PORT || '3007';
        const timer: any = setTimeout(() => {
            try {
                require('node:child_process').spawn('cmd', ['/c', 'start', '""', `http://127.0.0.1:${port}`], {
                    detached: true,
                    stdio: 'ignore',
                    windowsHide: true,
                }).unref();
            } catch { /* 打不开浏览器不影响服务 */ }
        }, 1500);
        if (timer && typeof timer.unref === 'function') timer.unref();
    }
}
