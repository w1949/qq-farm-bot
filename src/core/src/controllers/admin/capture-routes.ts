import type { Application, Request, Response } from 'express';
import type { AdminContext } from './context';
export {};

/**
 * 本机抓包取 Code 的路由。
 *
 * 目标：本机（Windows）双击 exe 运行后，在「添加账号 → 输入 Code 登录」里点一次
 * 「自动抓取」，程序自己完成：
 *   1. 检测本机 QQ 是否在运行（只读进程列表，不操作 QQ 界面）；
 *   2. 启动内置 MITM 代理（默认 18000）；
 *   3. Windows 下把根证书装进当前用户 Root 存储，并把系统代理指向本机代理；
 *   4. 轮询抓包会话，网关 WS 出现 `code=` 时把 Code 返回给前端自动填入输入框。
 *
 * 不碰 QQ 界面，小程序由用户自己打开。
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');

const { createCaptureCore } = require('../../capture/index');
const { getDataDir, ensureDataDir } = require('../../config/runtime-paths');
const { createModuleLogger } = require('../../services/logger');
const store = require('../../models/store');
const { createAuthRequired } = require('./middleware');

const logger = createModuleLogger('capture-route');
const SESSION_ID = 'panel';
const IS_WIN = process.platform === 'win32';

let captureCore: any = null;
let coreReady: Promise<void> | null = null;
const state = {
    startedAt: '',
    systemProxyOn: false,
    caInstalled: false,
    lastError: '',
    qqPath: '',
};

function ensureCore(): any {
    if (captureCore) return captureCore;
    captureCore = createCaptureCore({
        log: (level: string, message: string) => {
            if (level === 'error') logger.error(message);
            else logger.info(message);
        },
    });
    // 只对农场网关做 TLS 中间人；其余 *.qq.com 流量走原始隧道，避免证书未信任时把 QQ 整体打挂。
    if (captureCore && captureCore.config) {
        captureCore.config.captureHosts = ['*.nqf.qq.com'];
    }
    coreReady = captureCore && captureCore.ready ? captureCore.ready : null;
    return captureCore;
}

async function ensureSession(): Promise<void> {
    const core = ensureCore();
    if (coreReady) await coreReady.catch(() => undefined);
    // createSession 会覆盖同 id 会话并清空代理状态，因此只在缺失时创建。
    if (core.sessionStore && typeof core.sessionStore.hasSession === 'function' && core.sessionStore.hasSession(SESSION_ID)) {
        return;
    }
    await core.handleApiRequest('POST', '/api/sessions', { platform: 'qq' }, { sessionId: SESSION_ID });
}

function runCommand(file: string, args: string[], timeout = 15000): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
        execFile(file, args, { timeout, windowsHide: true }, (error: any, stdout: string, stderr: string) => {
            resolve({ code: error && typeof error.code === 'number' ? error.code : (error ? 1 : 0), stdout: String(stdout || ''), stderr: String(stderr || '') });
        });
    });
}

/** 本机是否运行着桌面 QQ（只读检测，不产生任何 QQ 侧操作） */
async function detectQq(): Promise<{ running: boolean; path: string }> {
    if (!IS_WIN) return { running: false, path: '' };
    const result = await runCommand('tasklist', ['/FI', 'IMAGENAME eq QQ.exe', '/FO', 'CSV', '/NH']);
    const running = /qq\.exe/i.test(result.stdout);
    let qqPath = '';
    if (running) {
        const paths = await runCommand('powershell', [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "(Get-Process QQ -ErrorAction SilentlyContinue | Select-Object -First 1).Path",
        ]);
        qqPath = paths.stdout.trim();
    }
    state.qqPath = qqPath;
    return { running, path: qqPath };
}

/**
 * 本机是否运行着桌面微信（只读检测）。兼容旧版 WeChat.exe 与 4.0 版 Weixin.exe。
 */
async function detectWechat(): Promise<{ running: boolean; path: string; exe: string }> {
    if (!IS_WIN) return { running: false, path: '', exe: '' };
    for (const exe of ['Weixin.exe', 'WeChat.exe']) {
        const result = await runCommand('tasklist', ['/FI', `IMAGENAME eq ${exe}`, '/FO', 'CSV', '/NH']);
        if (!new RegExp(exe.replace('.', '\\.'), 'i').test(result.stdout)) continue;
        const proc = exe.replace('.exe', '');
        const paths = await runCommand('powershell', [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `(Get-Process ${proc} -ErrorAction SilentlyContinue | Select-Object -First 1).Path`,
        ]);
        return { running: true, path: paths.stdout.trim(), exe };
    }
    return { running: false, path: '', exe: '' };
}

const WININET_REFRESH = `
$code = @"
using System;
using System.Runtime.InteropServices;
public class WinINet {
  [DllImport("wininet.dll", SetLastError = true)]
  public static extern bool InternetSetOption(IntPtr h, int o, IntPtr b, int l);
}
"@
Add-Type -TypeDefinition $code -ErrorAction SilentlyContinue
[WinINet]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
[WinINet]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
`;

/** 打开/关闭 Windows 系统代理（当前用户 WinINET 设置，Chromium 内核会跟随） */
async function setSystemProxy(enable: boolean, port: number): Promise<void> {
    if (!IS_WIN) throw new Error('系统代理自动配置仅支持 Windows');
    const reg = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
    if (enable) {
        await runCommand('reg', ['add', reg, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f']);
        await runCommand('reg', ['add', reg, '/v', 'ProxyServer', '/t', 'REG_SZ', '/d', `127.0.0.1:${port}`, '/f']);
        await runCommand('reg', ['add', reg, '/v', 'ProxyOverride', '/t', 'REG_SZ', '/d', 'localhost;127.*;<local>', '/f']);
    } else {
        await runCommand('reg', ['add', reg, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '0', '/f']);
    }
    await runCommand('powershell', ['-NoProfile', '-NonInteractive', '-Command', WININET_REFRESH]);
    state.systemProxyOn = enable;
}

function caFilePath(): string {
    return path.join(getDataDir(), 'capture', 'qq-farm-ca.cer');
}

/** 导出根 CA（DER），返回 { file, thumbprint } */
async function exportCa(): Promise<{ file: string; thumbprint: string }> {
    const core = ensureCore();
    if (coreReady) await coreReady.catch(() => undefined);
    const der: Buffer = core.getCaCertDer();
    const file = caFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, der);
    const thumbprint = crypto.createHash('sha1').update(der).digest('hex').toUpperCase();
    return { file, thumbprint };
}

async function checkCaInStore(thumbprint: string, scope: 'CurrentUser' | 'LocalMachine'): Promise<boolean> {
    const result = await runCommand('powershell', [
        '-NoProfile', '-NonInteractive', '-Command',
        `if (Get-ChildItem Cert:\\${scope}\\Root -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq '${thumbprint}' }) { 'yes' } else { 'no' }`,
    ]);
    return result.stdout.trim() === 'yes';
}

/** 安装根证书：先当前用户（免管理员），失败再提权装到本机 Root。返回安装结果。 */
async function installCa(): Promise<{ installed: boolean; scope: string; file: string; detail: string }> {
    if (!IS_WIN) return { installed: false, scope: '', file: '', detail: '非 Windows' };
    const { file, thumbprint } = await exportCa();

    if (await checkCaInStore(thumbprint, 'CurrentUser')) {
        state.caInstalled = true;
        return { installed: true, scope: 'CurrentUser', file, detail: '已在当前用户根存储' };
    }
    const importUser = await runCommand('powershell', [
        '-NoProfile', '-NonInteractive', '-Command',
        `Import-Certificate -FilePath '${file}' -CertStoreLocation Cert:\\CurrentUser\\Root | Out-Null; 'ok'`,
    ], 30000);
    if (importUser.code === 0 && importUser.stdout.includes('ok') && await checkCaInStore(thumbprint, 'CurrentUser')) {
        state.caInstalled = true;
        return { installed: true, scope: 'CurrentUser', file, detail: '当前用户根证书已安装' };
    }

    // 当前用户被策略拦截：弹 UAC，由 certutil 安装到本机根存储（全局生效）。
    const escaped = file.replace(/'/g, "''");
    await runCommand('powershell', [
        '-NoProfile', '-NonInteractive', '-Command',
        `Start-Process -FilePath certutil.exe -ArgumentList '-addstore','-f','Root','${escaped}' -Verb RunAs -Wait`,
    ], 90000);
    if (await checkCaInStore(thumbprint, 'LocalMachine')) {
        state.caInstalled = true;
        return { installed: true, scope: 'LocalMachine', file, detail: '已通过 UAC 安装到本机根存储' };
    }

    state.caInstalled = false;
    return {
        installed: false,
        scope: '',
        file,
        detail: `自动安装失败：${(importUser.stderr || importUser.stdout).trim().slice(0, 160)}；请手动双击该文件安装到「受信任的根证书颁发机构」`,
    };
}

async function caTrustState(): Promise<{ installed: boolean; scope: string; file: string }> {
    if (!IS_WIN) return { installed: false, scope: '', file: caFilePath() };
    try {
        const { file, thumbprint } = await exportCa();
        if (await checkCaInStore(thumbprint, 'CurrentUser')) return { installed: true, scope: 'CurrentUser', file };
        if (await checkCaInStore(thumbprint, 'LocalMachine')) return { installed: true, scope: 'LocalMachine', file };
        return { installed: false, scope: '', file };
    } catch {
        return { installed: false, scope: '', file: caFilePath() };
    }
}

async function snapshot(): Promise<any> {
    await ensureSession();
    const core = ensureCore();
    const res = await core.handleApiRequest('GET', `/api/sessions/${SESSION_ID}/state`, {}, { sessionId: SESSION_ID });
    return res.body && res.body.data ? res.body.data : null;
}

function mountCaptureRoutes(app: Application, ctx: AdminContext): void {
    const authRequired = createAuthRequired(ctx);

    /** 状态：QQ 是否在运行、代理、证书、已抓到的 Code */
    app.get('/api/capture/status', authRequired, async (_req: Request, res: Response) => {
        try {
            const qq = await detectQq();
            const wechat = await detectWechat();
            const snap = await snapshot();
            const proxyRunning = !!(snap && snap.proxy && snap.proxy.running);
            const qqChannel = snap && snap.channels ? snap.channels.qq : null;
            const wxChannel = snap && snap.channels ? snap.channels.wx : null;
            const codes = qqChannel && Array.isArray(qqChannel.codes) ? qqChannel.codes : [];
            const wxCodes = wxChannel && Array.isArray(wxChannel.codes) ? wxChannel.codes : [];
            const ca = await caTrustState();
            state.caInstalled = ca.installed;
            if (!proxyRunning && state.systemProxyOn) {
                // 代理已随会话自动停止时把系统代理恢复，避免本机断网
                await setSystemProxy(false, 0).catch(() => undefined);
            }
            res.json({
                ok: true,
                data: {
                    platform: process.platform,
                    windows: IS_WIN,
                    qq: { running: qq.running, path: qq.path },
                    wechat,
                    ca,
                    proxy: {
                        running: proxyRunning,
                        port: snap && snap.publicInfo ? Number(snap.publicInfo.mitmPort) || 0 : 0,
                        addresses: snap && snap.publicInfo ? snap.publicInfo.addresses : [],
                        systemProxyOn: state.systemProxyOn,
                        error: snap && snap.proxy ? String(snap.proxy.error || '') : '',
                    },
                    code: codes.length ? String(codes[0].code || '') : '',
                    openId: codes.length ? String(codes[0].openid || '') : '',
                    capturedAt: codes.length ? String(codes[0].at || '') : '',
                    wxCode: wxCodes.length ? String(wxCodes[0].code || '') : '',
                    wxOpenId: wxCodes.length ? String(wxCodes[0].openid || '') : '',
                    wxCapturedAt: wxCodes.length ? String(wxCodes[0].at || '') : '',
                    error: state.lastError || '',
                },
            });
        } catch (e: any) {
            res.status(500).json({ ok: false, error: String(e && e.message ? e.message : e) });
        }
    });

    /** 开始抓包：装证书 + 启代理 + 设系统代理 */
    app.post('/api/capture/start', authRequired, async (_req: Request, res: Response) => {
        try {
            ensureDataDir();
            state.lastError = '';
            let ca: any = { installed: false, scope: '', file: caFilePath() };
            if (IS_WIN) {
                ca = await installCa().catch((error: any) => ({
                    installed: false,
                    scope: '',
                    file: caFilePath(),
                    detail: String(error && error.message ? error.message : error),
                }));
                state.caInstalled = !!ca.installed;
            }

            const qq = await detectQq();
            await ensureSession();
            const core = ensureCore();
            const started = await core.handleApiRequest('POST', '/api/capture/start', {}, { sessionId: SESSION_ID });
            if (!started.body || started.body.ok !== true) {
                throw new Error((started.body && started.body.error) || '抓包代理启动失败');
            }
            const snap = started.body.data || {};
            const port = Number(snap.publicInfo && snap.publicInfo.mitmPort) || 0;

            if (IS_WIN && port) {
                if (ca.installed) {
                    await setSystemProxy(true, port).catch((error: any) => {
                        state.lastError = String(error && error.message ? error.message : error);
                        logger.warn('system proxy set failed', { error: state.lastError });
                    });
                } else {
                    // 证书未被信任前不接管系统代理，避免 QQ/小程序因证书校验失败报“网络异常”。
                    state.systemProxyOn = false;
                }
            }

            let hint = '抓包已启动';
            if (!qq.running) {
                hint = '尚未检测到本机 QQ 运行，请先登录桌面 QQ，再在 QQ 里打开「经典农场」小程序';
            } else if (IS_WIN && !ca.installed) {
                hint = '代理已开启但根证书未被信任，小程序可能提示网络异常；请先点「安装证书」，必要时重启 QQ';
            } else if (IS_WIN) {
                hint = '证书与代理已就绪，请在 QQ 里重新打开「经典农场」小程序，Code 会自动抓取';
            }

            state.startedAt = new Date().toISOString();
            res.json({
                ok: true,
                data: {
                    port,
                    qq,
                    windows: IS_WIN,
                    ca,
                    caInstalled: !!ca.installed,
                    systemProxyOn: state.systemProxyOn,
                    hint,
                    error: state.lastError || ca.detail || '',
                },
            });
        } catch (e: any) {
            state.lastError = String(e && e.message ? e.message : e);
            res.status(500).json({ ok: false, error: state.lastError });
        }
    });

    /** 停止抓包：关代理 + 删除会话（清空旧 Code/OpenID）+ 恢复系统代理 */
    app.post('/api/capture/stop', authRequired, async (_req: Request, res: Response) => {
        try {
            if (captureCore) {
                await ensureSession();
                await captureCore.handleApiRequest('POST', '/api/capture/stop', {}, { sessionId: SESSION_ID });
                // 一次性 Code 已消费/写入后，必须让下次抓包重新生成会话，避免状态轮询一直读到旧 Code。
                await captureCore.handleApiRequest('DELETE', `/api/sessions/${SESSION_ID}`, {}, { sessionId: SESSION_ID });
            }
            if (IS_WIN && state.systemProxyOn) {
                await setSystemProxy(false, 0).catch(() => undefined);
            }
            res.json({ ok: true, data: { systemProxyOn: state.systemProxyOn } });
        } catch (e: any) {
            res.status(500).json({ ok: false, error: String(e && e.message ? e.message : e) });
        }
    });

    /** 证书装好后再接管系统代理（避免未信任时把 QQ 网络打挂） */
    app.post('/api/capture/proxy/enable', authRequired, async (_req: Request, res: Response) => {
        try {
            if (!IS_WIN) {
                res.json({ ok: true, data: { systemProxyOn: false } });
                return;
            }
            const snap = await snapshot();
            const port = Number(snap && snap.publicInfo && snap.publicInfo.mitmPort) || 18000;
            await setSystemProxy(true, port);
            res.json({ ok: true, data: { systemProxyOn: state.systemProxyOn, port } });
        } catch (e: any) {
            res.status(500).json({ ok: false, error: String(e && e.message ? e.message : e) });
        }
    });

    /** 把刚抓到的新 Code 写回指定离线 QQ 账号；不自动启动账号。 */
    app.post('/api/capture/apply-code', authRequired, async (req: Request, res: Response) => {
        try {
            let code = String((req.body && req.body.code) || '').trim();
            const accountId = String((req.body && req.body.accountId) || '').trim();
            const requestedPlatform = String((req.body && req.body.platform) || '').trim().toLowerCase();
            const wantWx = /^(wx|wechat|weixin)/.test(requestedPlatform);
            const platformKey: 'qq' | 'wx' = wantWx ? 'wx' : 'qq';
            const snap = await snapshot();
            const channel: any = snap && snap.channels ? snap.channels[platformKey] : null;
            const channelCodes: any[] = channel && Array.isArray(channel.codes) ? channel.codes : [];
            if (!code) {
                code = String(channelCodes.length && channelCodes[0] ? channelCodes[0].code || '' : '').trim();
            }
            if (!code) {
                res.status(400).json({ ok: false, error: wantWx ? '尚未抓到微信 Code' : '尚未抓到新 Code' });
                return;
            }
            const samePlatform = (item: any) => platformKey === 'wx'
                ? ['wx', 'wechat', 'weixin'].includes(String(item.platform || '').toLowerCase())
                : String(item.platform || 'qq').toLowerCase() === 'qq';
            const accounts = (store.getAccounts().accounts || []);
            let target: any = accountId ? accounts.find((item: any) => String(item.id) === accountId) : null;
            if (!target) {
                const candidates = accounts.filter((item: any) => {
                    if (!samePlatform(item)) return false;
                    if (typeof ctx.provider?.isAccountRunning === 'function' && ctx.provider.isAccountRunning(String(item.id))) return false;
                    return true;
                });
                if (candidates.length === 1) target = candidates[0];
            }
            if (!target) {
                res.status(400).json({ ok: false, error: platformKey === 'wx'
                    ? '未找到离线微信账号；请在添加账号页直接填写新 Code'
                    : '未找到离线 QQ 账号；请在添加账号页直接填写新 Code' });
                return;
            }
            if (!samePlatform(target)) {
                res.status(400).json({ ok: false, error: platformKey === 'wx'
                    ? '该账号不是微信账号，不能使用微信抓包 Code'
                    : '该账号不是 QQ 账号，不能使用 QQ 抓包 Code' });
                return;
            }
            // 微信侧要补上 openID：网关握手缺这个参数会直接 400。
            const wxOpenId = platformKey === 'wx'
                ? String((channelCodes[0] && (channelCodes[0].openid || '')) || (req.body && req.body.openId) || '').trim()
                : '';
            store.addOrUpdateAccount({ id: String(target.id), code, ...(wxOpenId ? { openId: wxOpenId } : {}) });
            if (typeof ctx.provider?.addAccountLog === 'function') {
                ctx.provider.addAccountLog(platformKey === 'wx' ? 'wx_code_updated' : 'qq_code_updated', `账号 ${target.name || target.id} 已写入新抓取的 ${platformKey === 'wx' ? '微信' : 'QQ'} Code`, String(target.id), target.name || '');
            }
            res.json({
                ok: true,
                data: {
                    accountId: String(target.id),
                    accountName: String(target.name || target.nick || ''),
                    platform: platformKey,
                },
            });
        } catch (e: any) {
            res.status(500).json({ ok: false, error: String(e && e.message ? e.message : e) });
        }
    });

    /** 单独安装/重装根证书（先当前用户，失败弹 UAC 装本机） */
    app.post('/api/capture/ca', authRequired, async (_req: Request, res: Response) => {
        try {
            if (!IS_WIN) {
                res.json({ ok: false, error: '仅 Windows 支持自动安装根证书' });
                return;
            }
            const result = await installCa();
            state.caInstalled = result.installed;
            res.json({ ok: result.installed, data: result });
        } catch (e: any) {
            res.status(500).json({ ok: false, error: String(e && e.message ? e.message : e) });
        }
    });

    /** 下载根证书 DER，供手动安装（双击 → 受信任的根证书颁发机构） */
    app.get('/api/capture/ca-file', authRequired, async (_req: Request, res: Response) => {
        try {
            const core = ensureCore();
            if (coreReady) await coreReady.catch(() => undefined);
            const der: Buffer = core.getCaCertDer();
            res.setHeader('Content-Type', 'application/x-x509-ca-cert');
            res.setHeader('Content-Disposition', 'inline; filename="qq-farm-ca.cer"');
            res.send(der);
        } catch (e: any) {
            res.status(500).json({ ok: false, error: String(e && e.message ? e.message : e) });
        }
    });
}

module.exports = { mountCaptureRoutes };
