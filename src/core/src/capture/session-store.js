/**
 * 抓包会话管理
 *
 * 每个会话对应一次 iPhone 抓包登录流程：
 * - 独立 MITM 代理端口
 * - 抓到的 code/openid
 * - 好友 GID 集合与来源
 * - 对外公布的代理地址（多 IP：局域网 / Tailscale）
 */

function createSessionStore({ config } = {}) {
  const sessions = new Map();

  function createSession(id, platform = 'qq') {
    const session = {
      id,
      platform: platform === 'wx' ? 'wx' : 'qq',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      cancelled: false,
      completed: false,
      code: '',
      openId: '',
      friendGids: new Set(),
      friendSource: '',
      friendListComplete: false,
      proxy: {
        running: false,
        status: 'idle',
        error: '',
        port: 0,
        startedAt: '',
      },
      publicInfo: {
        host: '',
        addresses: [],
        mitmPort: 0,
        mitmProxyAutoStopSec: config.autoStopSec || 900,
        certUrl: '/cert/mitmproxy-ca-cert.cer',
      },
      bypassHosts: [],
    };
    sessions.set(id, session);
    return session;
  }

  function getSession(id) {
    return sessions.get(String(id || '')) || null;
  }

  function hasSession(id) {
    return sessions.has(String(id || ''));
  }

  function deleteSession(id) {
    const key = String(id || '');
    const session = sessions.get(key);
    if (session && session.proxy && typeof session.proxy.stop === 'function') {
      try {
        session.proxy.stop();
      } catch { /* 忽略 */ }
    }
    sessions.delete(key);
  }

  function markUpdated(session) {
    session.updatedAt = Date.now();
  }

  /** 启动代理后记录代理信息 */
  function setProxyInfo(session, proxyInfo) {
    session.proxy = {
      running: proxyInfo.running === true,
      status: proxyInfo.status || 'running',
      error: proxyInfo.error || '',
      port: Number(proxyInfo.port) || 0,
      startedAt: proxyInfo.startedAt || new Date().toISOString(),
      stop: proxyInfo.stop || null,
    };
    session.publicInfo = {
      host: proxyInfo.host || '',
      addresses: Array.isArray(proxyInfo.addresses) ? proxyInfo.addresses : [],
      mitmPort: Number(proxyInfo.port) || 0,
      mitmProxyAutoStopSec: proxyInfo.autoStopSec || config.autoStopSec || 900,
      certUrl: proxyInfo.certUrl || '/cert/mitmproxy-ca-cert.cer',
    };
    if (Array.isArray(proxyInfo.bypassHosts)) session.bypassHosts = proxyInfo.bypassHosts;
    markUpdated(session);
  }

  function setProxyError(session, error) {
    if (!session.proxy) session.proxy = {};
    session.proxy.error = String(error || '');
    session.proxy.status = 'error';
    session.proxy.running = false;
    markUpdated(session);
  }

  /** 记录抓到的登录 code / openid（按平台分开存：qq / wx 各一份） */
  function addCode(session, { code = '', openId = '', clientVersion = '', platform = '' } = {}) {
    let changed = false;
    const cleanCode = String(code || '').trim();
    const cleanOpenId = String(openId || '').trim();
    const key = ['wx', 'wechat', 'weixin'].includes(String(platform || '').toLowerCase()) ? 'wx' : 'qq';
    if (!session.codes) session.codes = {};
    const entry = session.codes[key] || (session.codes[key] = { code: '', openId: '', clientVersion: '', at: '' });
    if (cleanCode && cleanCode !== entry.code) {
      entry.code = cleanCode;
      entry.at = new Date().toISOString();
      changed = true;
    }
    if (cleanOpenId && cleanOpenId !== entry.openId) {
      entry.openId = cleanOpenId;
      changed = true;
    }
    if (cleanCode === entry.code && /^\d+(?:\.\d+){2,4}_\d{8}$/.test(clientVersion) && !entry.clientVersion) {
      entry.clientVersion = clientVersion;
      changed = true;
    }
    // 兼容旧字段（面板/旧逻辑读 session.code 的地方仍可用，只指向 qq）
    if (key === 'qq') {
      if (entry.code) session.code = entry.code;
      if (entry.openId) session.openId = entry.openId;
      if (entry.clientVersion) session.clientVersion = entry.clientVersion;
    }
    if (changed) markUpdated(session);
    return changed;
  }

  /** 取某平台抓到的 code 列表 */
  function getCodesArrayFor(session, platform = 'qq') {
    const key = ['wx', 'wechat', 'weixin'].includes(String(platform || '').toLowerCase()) ? 'wx' : 'qq';
    const entry = session.codes ? session.codes[key] : null;
    if (!entry || (!entry.code && !entry.openId)) return [];
    return [{ code: entry.code || '', gid: '', openid: entry.openId || '', ...(entry.clientVersion ? { clientVersion: entry.clientVersion } : {}), at: entry.at || '' }];
  }

  /** 记录好友 GID（去重） */
  function addFriendGids(session, { gids = [], source = '', complete = false } = {}) {
    let changed = false;
    for (const gid of Array.isArray(gids) ? gids : []) {
      const num = Number(gid);
      if (Number.isSafeInteger(num) && num > 0 && !session.friendGids.has(num)) {
        session.friendGids.add(num);
        changed = true;
      }
    }
    if (source) session.friendSource = source;
    if (complete) session.friendListComplete = true;
    if (changed || source || complete) markUpdated(session);
    return changed;
  }

  function getCodesArray(session) {
    return getCodesArrayFor(session, 'qq');
  }

  function buildSnapshot(session) {
    return {
      channels: (() => {
        const out = {};
        const platforms = ['qq', 'wx'];
        for (const p of platforms) {
          const codes = getCodesArrayFor(session, p);
          const captured = codes.length > 0;
          out[p] = {
            status: captured ? 'captured' : (session.proxy.running ? 'running' : 'idle'),
            codes,
          };
        }
        return out;
      })(),
      friends: {
        source: session.friendSource,
        items: [...session.friendGids].sort((a, b) => a - b).map(gid => ({ gid: String(gid) })),
        complete: session.friendListComplete === true,
      },
      publicInfo: { ...session.publicInfo },
      proxy: {
        running: session.proxy.running === true,
        status: session.proxy.status || 'idle',
        error: session.proxy.error || '',
        startedAt: session.proxy.startedAt || '',
      },
      captured: !!session.code,
    };
  }

  function listSessions() {
    return [...sessions.keys()];
  }

  /** 清理过期会话 */
  function cleanupExpired() {
    const cutoff = Date.now() - (config.sessionTtlMs || 60 * 60 * 1000);
    for (const [id, session] of sessions) {
      if (session.updatedAt < cutoff && !session.completed) {
        deleteSession(id);
      }
    }
  }

  return {
    addCode,
    addFriendGids,
    buildSnapshot,
    getCodesArrayFor,
    cleanupExpired,
    createSession,
    deleteSession,
    getCodesArray,
    getSession,
    hasSession,
    listSessions,
    markUpdated,
    setProxyError,
    setProxyInfo,
  };
}

module.exports = { createSessionStore };
