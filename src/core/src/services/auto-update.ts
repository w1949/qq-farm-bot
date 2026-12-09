export {};

/**
 * 自动更新：检查 → 下载 → 替换 exe → 重启。
 *
 * 更新清单可以是两种形态（同一个 URL 自动识别）：
 * 1) 自建 JSON：{ "version": "20261120", "url": "https://.../qq-farm-bot.exe", "md5": "…", "notes": "…" }
 * 2) GitHub Releases API：https://api.github.com/repos/<owner>/<repo>/releases/latest
 *    （自动在 assets 里挑以 .exe 结尾的那个）
 *
 * 更新清单地址是内置常量（不落盘、不允许从面板修改），确保客户端永远指向本项目发布处。
 */

const fs = require('node:fs');
const path = require('node:path');
const { getDataDir, getDataFile } = require('../config/runtime-paths');
const { APP_VERSION } = require('../config/app-version');
const { createModuleLogger } = require('./logger');

const logger = createModuleLogger('update');

const CONFIG_FILE = 'update-config.json';
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

// 内置更新源：写死在程序里，面板只展示状态，不提供修改入口。
const MANIFEST_URL: string = 'https://github.com/w1949/qq-farm-bot/releases/download/manifest/latest.json';

const DEFAULT_CONFIG: any = {
    manifestUrl: MANIFEST_URL,
    // 是否有新版时自动下载并安装（默认 false：只提示，避免半夜替换 exe）。
    autoInstall: false,
};

const state: any = {
    checking: false,
    downloading: false,
    lastCheckAt: '',
    lastError: '',
    remote: null,
    announcements: [],
    downloadPath: '',
    pendingInstall: false,
    progress: null,
};

let loopTimer: any = null;


function getVersion(): string {
    return APP_VERSION;
}

function isPackaged(): boolean {
    return !!(process as any).pkg;
}

function getTargetExe(): string {
    return isPackaged() ? process.execPath : '';
}

function readConfig(): any {
    try {
        const file: string = getDataFile(CONFIG_FILE);
        if (!fs.existsSync(file)) return { ...DEFAULT_CONFIG };
        const raw: any = JSON.parse(fs.readFileSync(file, 'utf8') || '{}');
        return {
            // 清单地址始终取内置常量，忽略历史配置文件里的值（旧版本可能写过本地自定义地址）。
            manifestUrl: MANIFEST_URL,
            autoInstall: raw?.autoInstall === true,
        };
    } catch {
        return { ...DEFAULT_CONFIG };
    }
}

function writeConfig(patch: any): any {
    // 只允许修改「有新版时自动安装」这一项；更新清单地址属于内置数据，传入也会被忽略。
    const current: any = readConfig();
    const next: any = {
        manifestUrl: MANIFEST_URL,
        autoInstall: patch && typeof patch.autoInstall === 'boolean' ? patch.autoInstall : current.autoInstall,
    };
    const dir: string = getDataDir();
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getDataFile(CONFIG_FILE), JSON.stringify(next, null, 2), 'utf8');
    return next;
}

async function checkForUpdate(): Promise<any> {
    if (state.checking) return { updating: true };
    if (!MANIFEST_URL) throw new Error('内置更新清单地址缺失');
    const config: any = readConfig();
    const effectiveUrl: string = MANIFEST_URL;

    state.checking = true;
    state.lastError = '';
    try {
        let manifest: any;
        try {
            manifest = normalizeManifest(await fetchJson(effectiveUrl));
        } catch (err: any) {
            throw err;
        }
        const hasUpdate: boolean = compareVersion(manifest.version, APP_VERSION) > 0;
        state.announcements = Array.isArray(manifest.announcements) ? manifest.announcements : [];
        state.remote = {
            ...manifest,
            hasUpdate,
            currentVersion: APP_VERSION,
            checkedAt: new Date().toISOString(),
        };
        state.lastCheckAt = state.remote.checkedAt;
        logger.info('update check done', { current: APP_VERSION, remote: manifest.version, hasUpdate });

        if (!hasUpdate) return { ...state.remote };

        // 下载地址可能因为清单里没写 url 而缺省（GitHub 形态一定带 url）。
        if (!manifest.url) {
            const ghMatch: any = effectiveUrl.match(/^https?:\/\/api\.github\.com\/repos\/([^/]+)\/([^/]+)/i);
            if (ghMatch) {
                const tag: string = manifest.version;
                manifest.url = `https://github.com/${ghMatch[1]}/${ghMatch[2]}/releases/download/v${tag}/qq-farm-bot.exe`;
                state.remote.url = manifest.url;
            }
        }

        if (config.autoInstall) {
            void applyUpdate().catch((err: any) => {
                logger.warn('auto update install failed', { error: err && err.message ? err.message : String(err) });
            });
        }
        return { ...state.remote };
    }
    catch (err: any) {
        state.lastError = err && err.message ? err.message : String(err);
        logger.warn('update check failed', { error: state.lastError });
        throw err;
    }
    finally {
        state.checking = false;
    }
}

function compareVersion(a: string, b: string): number {
    // 版本号形如 20261117 / 1.2.3，按数字段逐段比较。
    const pa: number[] = String(a || '').split(/[^\d]+/).filter(Boolean).map(Number);
    const pb: number[] = String(b || '').split(/[^\d]+/).filter(Boolean).map(Number);
    const len: number = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i += 1) {
        const x: number = pa[i] || 0;
        const y: number = pb[i] || 0;
        if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
}

function fetchJson(url: string, redirectsLeft = 5): Promise<any> {
    return new Promise((resolve, reject) => {
        const mod: any = url.startsWith('https:') ? require('node:https') : require('node:http');
        const req: any = mod.get(url, {
            headers: {
                'User-Agent': 'qq-farm-bot-updater',
                'Accept': 'application/vnd.github+json',
            },
            timeout: 20000,
        }, (res: any) => {
            const status: number = Number(res.statusCode || 0);
            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
                res.resume();
                if (redirectsLeft <= 0) {
                    reject(new Error('重定向次数过多'));
                    return;
                }
                resolve(fetchJson(String(res.headers.location), redirectsLeft - 1));
                return;
            }
            if (status !== 200) {
                res.resume();
                reject(new Error(`HTTP ${status}`));
                return;
            }
            let body: string = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: any) => { body += chunk; });
            res.on('end', () => {
                try {
                    resolve(JSON.parse(body));
                } catch {
                    reject(new Error('更新清单不是合法 JSON'));
                }
            });
        });
        req.on('timeout', () => req.destroy(new Error('请求超时')));
        req.on('error', (err: any) => reject(err));
    });
}

function normalizeManifest(raw: any): any {
    if (!raw || typeof raw !== 'object') throw new Error('更新清单格式无效');

    // GitHub Releases API：有 tag_name 与 assets
    if (raw.tag_name || Array.isArray(raw.assets)) {
        const version: string = String(raw.tag_name || raw.name || '').replace(/^v/i, '').trim();
        const assets: any[] = Array.isArray(raw.assets) ? raw.assets : [];
        const asset: any = assets.find((item: any) => /\.exe$/i.test(String(item?.name || '')))
            || assets.find((item: any) => /win/i.test(String(item?.name || '') + String(item?.label || '')));
        if (!asset || !asset.browser_download_url) throw new Error('该 Release 里没有 exe 产物');
        return {
            version,
            url: String(asset.browser_download_url),
            size: Number(asset.size || 0),
            md5: '',
            notes: String(raw.body || '').slice(0, 2000),
            publishedAt: String(raw.published_at || ''),
        };
    }

    const version: string = String(raw.version || raw.tag || '').replace(/^v/i, '').trim();
    const url: string = String(raw.url || raw.downloadUrl || '').trim();
    if (!version) throw new Error('更新清单缺少 version');
    if (!/^https?:\/\//i.test(url) && !/^https?:\/\//i.test(String(raw.manifestUrl || '')))
        throw new Error('更新清单缺少可下载的 url');
    return {
        version,
        url: url.startsWith('http') ? url : '',
        size: Number(raw.size || 0),
        md5: String(raw.md5 || '').trim().toLowerCase(),
        notes: String(raw.notes || raw.changelog || '').slice(0, 2000),
        publishedAt: String(raw.publishedAt || raw.published_at || ''),
        announcements: normalizeAnnouncements(raw.announcements, String(raw.version || ''), String(raw.publishedAt || ''), String(raw.notes || '')),
    };
}

/** 公告历史：最多保留 10 条，新的在前；清单里没带历史时用当前版本兜底。 */
function normalizeAnnouncements(list: any, version: string, publishedAt: string, notes: string): any[] {
    const out: any[] = [];
    if (Array.isArray(list)) {
        for (const item of list) {
            const ver: string = String(item?.version || '').replace(/^v/i, '').trim();
            const text: string = String(item?.notes || item?.notesMarkdown || '').trim();
            if (!ver || !text) continue;
            out.push({ version: ver, publishedAt: String(item?.publishedAt || ''), notes: text.slice(0, 4000) });
            if (out.length >= 10) break;
        }
    }
    if (!out.length && version && notes) {
        out.push({ version, publishedAt, notes });
    }
    return out.slice(0, 10);
}

async function fetchText(url: string, redirectsLeft = 5): Promise<string> {
    return new Promise((resolve, reject) => {
        const mod: any = url.startsWith('https:') ? require('node:https') : require('node:http');
        const req: any = mod.get(url, {
            headers: { 'User-Agent': 'qq-farm-bot-updater', 'Accept': '*/*' },
            timeout: 20000,
        }, (res: any) => {
            const status: number = Number(res.statusCode || 0);
            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
                res.resume();
                if (redirectsLeft <= 0) {
                    reject(new Error('重定向次数过多'));
                    return;
                }
                resolve(fetchText(String(res.headers.location), redirectsLeft - 1));
                return;
            }
            if (status !== 200) {
                res.resume();
                reject(new Error(`HTTP ${status}`));
                return;
            }
            let body: string = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: any) => { body += chunk; });
            res.on('end', () => resolve(body));
        });
        req.on('timeout', () => req.destroy(new Error('请求超时')));
        req.on('error', (err: any) => reject(err));
    });
}

function formatBytes(bytes: number): string {
    if (!bytes || bytes <= 0) return '0 B';
    const units: string[] = ['B', 'KB', 'MB', 'GB'];
    let value: number = bytes;
    let unit: number = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function updateProgress(patch: any): void {
    const base: any = state.progress || {};
    state.progress = { ...base, ...patch, updatedAt: new Date().toISOString() };
}

function download(url: string, dest: string, redirectsLeft = 5): Promise<string> {
    return downloadChunked(url, dest, redirectsLeft).catch((err: any) => {
        // 分块下载不可用（服务端不支持 Range 等）时退回单线程整包下载
        logger.warn('chunked download failed, fallback to single stream', { error: err && err.message ? err.message : String(err) });
        return downloadSingle(url, dest, redirectsLeft);
    });
}

interface ProbeResult { url: string; total: number; ranges: boolean }

/** 探测下载地址的真实大小与是否支持 Range（跟着重定向走）。 */
function probeDownload(url: string, redirectsLeft = 5): Promise<ProbeResult> {
    return new Promise((resolve, reject) => {
        const mod: any = url.startsWith('https:') ? require('node:https') : require('node:http');
        const req: any = mod.get(url, {
            headers: { 'User-Agent': 'qq-farm-bot-updater', 'Accept': '*/*', Range: 'bytes=0-0' },
            timeout: 20000,
        }, (res: any) => {
            const status: number = Number(res.statusCode || 0);
            res.resume();
            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
                if (redirectsLeft <= 0) {
                    reject(new Error('重定向次数过多'));
                    return;
                }
                resolve(probeDownload(String(res.headers.location), redirectsLeft - 1));
                return;
            }
            if (status === 206) {
                const range: string = String(res.headers['content-range'] || '');
                const m: any = range.match(/\/(\d+)\s*$/);
                const total: number = m ? Number(m[1]) : 0;
                resolve({ url, total, ranges: total > 0 });
                return;
            }
            if (status === 200) {
                resolve({ url, total: Number(res.headers['content-length'] || 0), ranges: false });
                return;
            }
            reject(new Error(`下载失败 HTTP ${status}`));
        });
        req.on('timeout', () => req.destroy(new Error('探测超时')));
        req.on('error', (err: any) => reject(err));
    });
}

const CHUNK_MAX_PARTS: number = 8;
const CHUNK_MIN_SIZE: number = 2 * 1024 * 1024;

/** 单线程整包下载（Range 不可用时的兜底）。 */
function downloadSingle(url: string, dest: string, redirectsLeft = 5): Promise<string> {

    return new Promise((resolve, reject) => {
        const mod: any = url.startsWith('https:') ? require('node:https') : require('node:http');
        const req: any = mod.get(url, {
            headers: { 'User-Agent': 'qq-farm-bot-updater', 'Accept': 'application/octet-stream' },
            timeout: 30000,
        }, (res: any) => {
            const status: number = Number(res.statusCode || 0);
            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
                res.resume();
                if (redirectsLeft <= 0) {
                    reject(new Error('重定向次数过多'));
                    return;
                }
                resolve(downloadSingle(String(res.headers.location), dest, redirectsLeft - 1));
                return;
            }
            if (status !== 200) {
                res.resume();
                reject(new Error(`下载失败 HTTP ${status}`));
                return;
            }

            const headerTotal: number = Number(res.headers['content-length'] || 0);
            const remoteSize: number = Number((state.remote && state.remote.size) || 0);
            const total: number = headerTotal || remoteSize;
            const startedAt: number = Date.now();
            let received: number = 0;

            updateProgress({
                stage: 'download',
                received: 0,
                total,
                percent: 0,
                speed: 0,
                etaSec: null,
                startedAt: new Date(startedAt).toISOString(),
                message: `正在下载 ${total ? formatBytes(total) : ''}`.trim(),
            });

            res.on('data', (chunk: any) => {
                received += chunk.length;
                const elapsed: number = Math.max(0.001, (Date.now() - startedAt) / 1000);
                const speed: number = received / elapsed;
                const percent: number = total ? Math.min(99.9, Math.round((received / total) * 1000) / 10) : 0;
                const etaSec: number | null = total && speed > 0 ? Math.max(0, Math.round((total - received) / speed)) : null;
                updateProgress({
                    received,
                    speed: Math.round(speed),
                    percent,
                    etaSec,
                    message: total
                        ? `正在下载 ${formatBytes(received)} / ${formatBytes(total)}`
                        : `正在下载 ${formatBytes(received)}`,
                });
            });

            const out: any = fs.createWriteStream(dest);
            out.on('finish', () => {
                updateProgress({ percent: 100, received, etaSec: 0, message: '下载完成' });
                out.close(() => resolve(dest));
            });
            out.on('error', (err: any) => reject(err));
            res.on('error', (err: any) => reject(err));
            res.pipe(out);
        });
        req.on('timeout', () => req.destroy(new Error('下载超时')));
        req.on('error', (err: any) => reject(err));
    });
}


interface ChunkState { index: number; start: number; end: number; done: number; file: string; active: boolean }

function fetchChunk(url: string, start: number, end: number, file: string, chunk: ChunkState, onData: (n: number) => void, redirectsLeft = 5): Promise<void> {
    return new Promise((resolve, reject) => {
        let existing: number = 0;
        try {
            existing = fs.existsSync(file) ? fs.statSync(file).size : 0;
        } catch {
            existing = 0;
        }
        if (existing >= end - start + 1) {
            chunk.done = end - start + 1;
            resolve();
            return;
        }
        const from: number = start + existing;
        chunk.done = existing;
        const mod: any = url.startsWith('https:') ? require('node:https') : require('node:http');
        const req: any = mod.get(url, {
            headers: {
                'User-Agent': 'qq-farm-bot-updater',
                'Accept': '*/*',
                'Range': `bytes=${from}-${end}`,
            },
            timeout: 30000,
        }, (res: any) => {
            const status: number = Number(res.statusCode || 0);
            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
                res.resume();
                if (redirectsLeft <= 0) {
                    reject(new Error('重定向次数过多'));
                    return;
                }
                chunk.done = 0;
                resolve(fetchChunk(String(res.headers.location), start, end, file, chunk, onData, redirectsLeft - 1));
                return;
            }
            if (status !== 206 && status !== 200) {
                res.resume();
                reject(new Error(`分块下载失败 HTTP ${status}`));
                return;
            }
            const out: any = fs.createWriteStream(file, { flags: existing > 0 ? 'a' : 'w' });
            res.on('data', (buf: any) => {
                chunk.done += buf.length;
                onData(buf.length);
            });
            out.on('finish', () => out.close(() => resolve()));
            out.on('error', (err: any) => reject(err));
            res.on('error', (err: any) => reject(err));
            res.pipe(out);
        });
        req.on('timeout', () => req.destroy(new Error('分块下载超时')));
        req.on('error', (err: any) => reject(err));
    });
}

function concatParts(parts: string[], dest: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const out: any = fs.createWriteStream(dest);
        out.on('error', (err: any) => reject(err));
        let i: number = 0;
        const next = () => {
            if (i >= parts.length) {
                out.end(() => out.on('close', () => resolve(dest)));
                return;
            }
            const rs: any = fs.createReadStream(parts[i++]);
            rs.on('error', (err: any) => reject(err));
            rs.on('end', next);
            rs.pipe(out, { end: false });
        };
        next();
    });
}

/** 多线程分块下载：按 Range 把文件切成多段并发拉取，支持断点续传，结束后合并。 */
async function downloadChunked(url: string, dest: string, redirectsLeft = 5): Promise<string> {
    const probe: ProbeResult = await probeDownload(url, redirectsLeft);
    const total: number = probe.total || Number((state.remote && state.remote.size) || 0);
    if (!probe.ranges || !total || total < CHUNK_MIN_SIZE) throw new Error('服务端不支持分块下载');

    const parts: number = Math.max(2, Math.min(CHUNK_MAX_PARTS, Math.ceil(total / (16 * 1024 * 1024))));
    const chunkSize: number = Math.ceil(total / parts);
    const chunks: ChunkState[] = [];
    for (let i = 0; i < parts; i += 1) {
        const start: number = i * chunkSize;
        const end: number = Math.min(total - 1, start + chunkSize - 1);
        if (start > end) break;
        chunks.push({
            index: i,
            start,
            end,
            done: 0,
            file: `${dest}.part${i}`,
            active: false,
        });
    }

    // 已有分片文件时按实际大小续传
    let received: number = 0;
    for (const c of chunks) {
        try {
            if (fs.existsSync(c.file)) {
                const size: number = fs.statSync(c.file).size;
                const need: number = c.end - c.start + 1;
                if (size >= need) {
                    c.done = need;
                    received += need;
                } else {
                    c.done = size;
                    received += size;
                }
            }
        } catch { /* 忽略 */ }
    }

    const startedAt: number = Date.now();
    let lastBytes: number = received;
    let lastAt: number = startedAt;
    let speed: number = 0;
    updateProgress({
        stage: 'download',
        received,
        total,
        percent: total ? Math.min(99.9, Math.round((received / total) * 1000) / 10) : 0,
        speed: 0,
        etaSec: null,
        startedAt: new Date(startedAt).toISOString(),
        message: `正在下载 ${formatBytes(total)}（${chunks.length} 线程）`,
    });

    const timer: any = setInterval(() => {
        const now: number = Date.now();
        const delta: number = Math.max(0, received - lastBytes);
        const elapsed: number = Math.max(0.001, (now - lastAt) / 1000);
        if (delta > 0) {
            speed = speed ? Math.round(speed * 0.7 + (delta / elapsed) * 0.3) : Math.round(delta / elapsed);
            lastBytes = received;
            lastAt = now;
        }
        const percent: number = total ? Math.min(99.9, Math.round((received / total) * 1000) / 10) : 0;
        const etaSec: number | null = total && speed > 0 ? Math.max(0, Math.round((total - received) / speed)) : null;
        updateProgress({
            received,
            speed,
            percent,
            etaSec,
            message: `正在下载 ${formatBytes(received)} / ${formatBytes(total)}`,
        });
    }, 400);
    if (timer && typeof timer.unref === 'function') timer.unref();

    const onData = (n: number) => { received += n; };

    try {
        // 简单并发池：同时最多 4 个分片
        const concurrency: number = 4;
        let cursor: number = 0;
        const worker = async (): Promise<void> => {
            while (true) {
                const idx: number = cursor++;
                if (idx >= chunks.length) return;
                const c: ChunkState = chunks[idx];
                c.active = true;
                await fetchChunk(probe.url, c.start, c.end, c.file, c, onData);
                c.active = false;
            }
        };
        await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, () => worker()));

        const mergedSize: number = chunks.reduce((sum: number, c: ChunkState) => sum + (fs.existsSync(c.file) ? fs.statSync(c.file).size : 0), 0);
        if (mergedSize !== total) throw new Error(`分块下载不完整（${mergedSize}/${total}）`);

        await concatParts(chunks.map((c: ChunkState) => c.file), dest);
        for (const c of chunks) {
            try { fs.unlinkSync(c.file); } catch { /* 忽略 */ }
        }
        updateProgress({ percent: 100, received: total, etaSec: 0, message: '下载完成' });
        return dest;
    } finally {
        if (timer) clearInterval(timer);
    }
}

function fileMd5(file: string): string {
    const crypto: any = require('node:crypto');
    const buf: Buffer = fs.readFileSync(file);
    return crypto.createHash('md5').update(buf).digest('hex');
}

function buildUpdaterScript(target: string, source: string): string {
    // 只生成一个 VBS，不再生成 bat：路径里常带中文（如 D:\\下载\\data），
    // VBS 若按 UTF-8 写盘，wscript 会用 ANSI(GBK) 解码，路径变乱码并报
    // 80070002「系统找不到指定的文件」。因此脚本按 UTF-16LE + BOM 保存。
    const dir: string = path.join(getDataDir(), 'update');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const pid: number = process.pid;
    const logFile: string = path.join(dir, 'update-apply.log');
    const errFile: string = path.join(dir, 'update-error.txt');
    const vbsPath: string = path.join(dir, 'apply-update.vbs');
    const batPath: string = path.join(dir, 'apply-update.bat');
    const q = (p: string): string => '"' + String(p).replace(/"/g, '""') + '"';
    const vbs: string[] = [
        'Option Explicit',
        'Dim fso, sh, pid, target, source, vbsPath, batPath, logFile, errFile, ok, n, f, ef',
        'Set fso = CreateObject("Scripting.FileSystemObject")',
        'Set sh = CreateObject("WScript.Shell")',
        'pid = ' + String(pid),
        'target = ' + q(target),
        'source = ' + q(source),
        'vbsPath = ' + q(vbsPath),
        'batPath = ' + q(batPath),
        'logFile = ' + q(logFile),
        'errFile = ' + q(errFile),
        'Sub Log(msg)',
        '  On Error Resume Next',
        '  Dim lf',
        '  Set lf = fso.OpenTextFile(logFile, 8, True)',
        '  lf.WriteLine Now & " " & msg',
        '  lf.Close',
        'End Sub',
        'Log "updater start pid=" & pid',
        'WScript.Sleep 1500',
        'ok = False',
        'For n = 1 To 150',
        '  On Error Resume Next',
        '  fso.CopyFile source, target, True',
        '  If Err.Number = 0 Then ok = True',
        '  Err.Clear',
        '  On Error GoTo 0',
        '  If ok Then Exit For',
        '  WScript.Sleep 1000',
        'Next',
        'On Error Resume Next',
        'If ok Then',
        '  Log "copy ok, restarting"',
        'Else',
        '  Log "copy failed finally"',
        '  Set ef = fso.CreateTextFile(errFile, True, False)',
        '  ef.WriteLine "COPY_FAILED"',
        '  ef.Close',
        'End If',
        'sh.Run Chr(34) & target & Chr(34), 1, False',
        'If ok Then',
        '  fso.DeleteFile source, True',
        'End If',
        'fso.DeleteFile batPath, True',
        // 延迟自删脚本（ren 到 tmp 名再删，避免占用）
        'sh.Run "cmd /c ping 127.0.0.1 -n 4 >nul & del /f /q " & Chr(34) & vbsPath & Chr(34), 0, False',
        '',
    ];
    fs.writeFileSync(vbsPath, '\uFEFF' + vbs.join('\r\n'), 'utf16le');
    return vbsPath;
}

async function applyUpdate(): Promise<any> {
    if (!isPackaged()) throw new Error('当前不是打包后的 exe，只支持在 Windows 单文件版上安装更新');
    if (process.platform !== 'win32') throw new Error('自动替换 exe 目前只支持 Windows');
    if (state.downloading) return { downloading: true };
    if (!state.remote || !state.remote.hasUpdate) throw new Error('请先检查更新');

    state.downloading = true;
    state.lastError = '';
    try {
        const remote: any = state.remote;
        if (!remote.url) throw new Error('更新清单缺少下载地址');
        const dir: string = path.join(getDataDir(), 'update');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const dest: string = path.join(dir, `qq-farm-bot-${remote.version}.exe`);
        updateProgress({ stage: 'download', received: 0, total: Number(remote.size || 0), percent: 0, speed: 0, etaSec: null, message: '准备下载…', startedAt: new Date().toISOString() });
        await download(remote.url, dest);

        updateProgress({ stage: 'verify', percent: 100, etaSec: 0, message: '校验文件完整性…' });
        const size: number = fs.existsSync(dest) ? fs.statSync(dest).size : 0;
        if (size < 20 * 1024 * 1024) throw new Error(`下载文件过小（${size} 字节），可能不是完整 exe`);
        if (remote.md5) {
            const actual: string = fileMd5(dest);
            if (actual !== remote.md5) throw new Error(`MD5 校验失败（期望 ${remote.md5}，实际 ${actual}）`);
        }
        state.downloadPath = dest;
        updateProgress({ stage: 'install', percent: 100, etaSec: null, message: '校验通过，准备替换并重启…' });

        const target: string = getTargetExe();
        const scriptPath: string = buildUpdaterScript(target, dest);
        state.pendingInstall = true;
        logger.info('update downloaded, restarting to install', { version: remote.version, target, scriptPath });

        // 先回响应，再退出进程，让 updater 脚本接管替换与重启。
        setTimeout(() => {
            try {
                require('node:child_process')
                    .spawn('wscript.exe', [scriptPath], { detached: true, stdio: 'ignore', windowsHide: true })
                    .unref();
            } catch (err: any) {
                logger.error('spawn updater failed', { error: err && err.message });
            }
            setTimeout(() => process.exit(0), 300);
        }, 500);

        return { version: remote.version, downloadPath: dest, restarting: true };
    }
    catch (err: any) {
        state.lastError = err && err.message ? err.message : String(err);
        updateProgress({ stage: 'error', message: state.lastError });
        logger.warn('update download failed', { error: state.lastError });
        throw err;
    }
    finally {
        state.downloading = false;
    }
}

/** 如果上次自动替换失败，把错误文件读出来并转到面板上显示，然后删除，避免一直静默。 */
function consumeInstallError(): void {
    try {
        const dir: string = path.join(getDataDir(), 'update');
        const errFile: string = path.join(dir, 'update-error.txt');
        if (fs.existsSync(errFile)) {
            const text: string = fs.readFileSync(errFile, 'utf8').trim();
            if (text.includes('COPY_FAILED')) {
                state.lastError = '更新失败：无法覆盖原程序（文件可能被占用），已重启旧版本';
            } else if (text) {
                state.lastError = text;
            }
            fs.unlinkSync(errFile);
        }
        const logFile: string = path.join(dir, 'update-apply.log');
        if (fs.existsSync(logFile) && state.pendingInstall && fs.statSync(logFile).size > 0) {
            const tail: string = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).filter(Boolean).slice(-2).join(' | ');
            if (tail) logger.info('last update apply log', { tail });
        }
        if (fs.existsSync(logFile)) fs.unlinkSync(logFile);
    } catch {
        // 忽略读取失败
    }
}

function getState(): any {
    consumeInstallError();
    const config: any = readConfig();
    return {
        currentVersion: APP_VERSION,
        packaged: isPackaged(),
        platform: process.platform,
        canInstall: isPackaged() && process.platform === 'win32',
        config: { autoInstall: config.autoInstall },
        checking: state.checking,
        downloading: state.downloading,
        lastCheckAt: state.lastCheckAt,
        lastError: state.lastError,
        remote: state.remote,
        announcements: state.announcements,
        pendingInstall: state.pendingInstall,
        progress: state.progress
            ? {
                ...state.progress,
                speedText: state.progress.speed ? `${formatBytes(state.progress.speed)}/s` : '',
                receivedText: formatBytes(Number(state.progress.received || 0)),
                totalText: state.progress.total ? formatBytes(Number(state.progress.total)) : '',
            }
            : null,
    };
}

function startAutoUpdateLoop(): void {
    if (loopTimer) return;
    const config: any = readConfig();
    const run = () => {
        void checkForUpdate().catch((err: any) => {
            logger.warn('auto update check failed', { error: err && err.message ? err.message : String(err) });
        });
    };
    setTimeout(run, 3000);
    loopTimer = setInterval(run, CHECK_INTERVAL_MS);
    if (loopTimer && typeof loopTimer.unref === 'function') loopTimer.unref();
}

module.exports = {
    APP_VERSION,
    getVersion,
    compareVersion,
    readConfig,
    writeConfig,
    checkForUpdate,
    applyUpdate,
    getState,
    startAutoUpdateLoop,
};
