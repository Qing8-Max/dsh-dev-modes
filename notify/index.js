import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { admit } from '../helpers/admission.js';

/**
 * 桌面通知（并入 dsh-dev-modes）。
 *
 * 三个时机提醒：
 *   - 回复完成（agent/turn-stopping）
 *   - 需要你选择（user-questions/request）
 *   - 需要你审批（approval/request）
 *   - 任务出错（agent/error）
 *
 * DSH 窗口在前台时**不弹**（避免打扰），此刻你在看别的窗口才提醒。
 * 弹窗由 helpers/notify-toast.ps1 完成（托盘气泡 + 提示音），不依赖任何模块。
 *
 * 状态：$DSH_HOME/storages/dsh-notify/state.json
 *   { "enabled": true, "silent": false, "lastAt": 0 }
 */

const HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
const STORE_DIR = path.join(HOME, 'storages', 'dsh-notify');
const STORE_FILE = path.join(STORE_DIR, 'state.json');
const LOG_FILE = path.join(STORE_DIR, 'requests.log');

const PKG_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TOAST_SCRIPT = path.join(PKG_ROOT, 'helpers', 'notify-toast.ps1');

/** 同一个会话同一类提醒的最小间隔，避免连续步骤刷屏。 */
const DEDUP_MS = 15_000;

const KIND_LABEL = {
  done: '回复完成',
  question: '需要你选择',
  approval: '需要审批',
  error: '任务出错',
};

/** 通知种类 -> 气泡图标与提示音档位（三档声音不同）。 */
const KIND_SOUND = {
  done: 'done',
  question: 'attention',
  approval: 'attention',
  error: 'error',
};

let config = { enabled: true, silent: false };

/** `${sessionId}|${kind}` -> 上次提醒时间 */
const lastFired = new Map();
const diag = { fired: 0, skipped: 0, failed: 0, lastError: null, lastAt: 0 };

function load() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      return {
        enabled: parsed.enabled !== false,
        silent: Boolean(parsed.silent),
      };
    }
  } catch {
    /* 用默认值 */
  }
  return { enabled: true, silent: false };
}

function save() {
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true });
    fs.writeFileSync(STORE_FILE, JSON.stringify(config, null, 2), 'utf8');
  } catch {
    /* 存储失败不影响提醒 */
  }
}

function logEvent(entry) {
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, JSON.stringify({ t: Date.now(), ...entry }) + '\n', 'utf8');
    const stat = fs.statSync(LOG_FILE);
    if (stat.size > 128 * 1024) {
      const lines = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').slice(-200);
      fs.writeFileSync(LOG_FILE, lines.join('\n') + '\n', 'utf8');
    }
  } catch {
    /* 日志失败不影响功能 */
  }
}

function shortId(value) {
  const text = String(value || '');
  return text.length > 8 ? text.slice(-8) : text;
}

function sessionOf(ctx, sessionId) {
  try {
    const sessions = ctx.get('sessions');
    return sessions && typeof sessions.get === 'function' ? sessions.get(sessionId) : undefined;
  } catch {
    return undefined;
  }
}

/** 子代理 / 侧会话的回合不算「你该回来了」，不提醒。 */
function isBackgroundSession(session) {
  const origin = session && session.header && session.header.origin;
  return origin === 'subagent' || origin === 'side';
}

/** 会话标题：拿得到就带上，拿不到只放短 id。 */
function sessionLabel(ctx, sessionId) {
  try {
    const session = sessionOf(ctx, sessionId);
    if (!session) return '会话 ' + shortId(sessionId);
    const titles = ctx.get('sessionTitle');
    const snapshot = titles && typeof titles.get === 'function' ? titles.get(session) : undefined;
    const title = snapshot && (snapshot.title || snapshot.text);
    return title ? String(title) : '会话 ' + shortId(sessionId);
  } catch {
    return '会话 ' + shortId(sessionId);
  }
}

function fireToast(title, text, kind, force) {
  return new Promise((resolve) => {
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      TOAST_SCRIPT,
      '-Title',
      String(title).slice(0, 120),
      '-Text',
      String(text).slice(0, 300),
      '-Kind',
      KIND_SOUND[kind] || 'done',
    ];
    if (force) args.push('-Force');
    if (config.silent) args.push('-Silent');
    execFile('powershell.exe', args, { windowsHide: true, timeout: 20_000 }, (err, stdout, stderr) => {
      if (err) {
        diag.failed += 1;
        diag.lastError = String(stderr || err.message || err).trim().slice(0, 300);
        logEvent({ kind: 'toast-failed', error: diag.lastError });
        resolve({ ok: false, suppressed: false, error: diag.lastError });
        return;
      }
      const out = String(stdout || '').trim();
      const suppressed = out.includes('SUPPRESSED');
      logEvent({ kind: suppressed ? 'toast-suppressed' : 'toast-shown', title, out: out.slice(0, 120) });
      resolve({ ok: true, suppressed });
    });
  });
}

/** 真正发一条提醒。sessionId + kind 相同且太密就跳过。 */
async function notify(ctx, sessionId, kind, detail) {
  if (!config.enabled) {
    diag.skipped += 1;
    return { ok: false, skipped: 'disabled' };
  }
  if (sessionId && isBackgroundSession(sessionOf(ctx, sessionId))) {
    diag.skipped += 1;
    return { ok: false, skipped: 'background-session' };
  }
  const key = String(sessionId || '') + '|' + kind;
  const now = Date.now();
  const previous = lastFired.get(key) || 0;
  if (now - previous < DEDUP_MS) {
    diag.skipped += 1;
    logEvent({ kind: 'dedup', kind2: kind, sessionId });
    return { ok: false, skipped: 'dedup' };
  }
  lastFired.set(key, now);
  diag.lastAt = now;
  const label = KIND_LABEL[kind] || kind;
  const title = 'DeepSeek Harness · ' + label;
  const text = detail ? String(detail).slice(0, 200) : sessionLabel(ctx, sessionId);
  logEvent({ kind: 'notify', kind2: kind, sessionId, text });
  const result = await fireToast(title, text, kind);
  if (result.ok && !result.suppressed) diag.fired += 1;
  return result;
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e5) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

export function apply(ctx) {
  config = load();

  const sessionIdOf = (agent) => {
    const value = agent && (agent.id || agent);
    return value ? String(value) : '';
  };

  // 1) 回复完成
  ctx.effect(() =>
    ctx.on('agent/turn-stopping', (payload) => {
      const agent = payload && payload.agent;
      notify(ctx, sessionIdOf(agent), 'done').catch(() => {});
    }),
  );

  // 2) 需要你选择：waterfall，提醒之后立刻把调用交回原流程
  ctx.effect(() =>
    ctx.on('user-questions/request', (request, next) => {
      const agent = request && (request.agent || request);
      notify(ctx, sessionIdOf(agent), 'question', '有个问题等你回答').catch(() => {});
      return next();
    }),
  );

  // 3) 需要审批
  ctx.effect(() =>
    ctx.on('approval/request', (request, next) => {
      const agent = request && (request.agent || request);
      const what = request && (request.title || request.toolName || request.reason);
      notify(ctx, sessionIdOf(agent), 'approval', what ? '等待审批：' + what : '有操作等你审批').catch(() => {});
      return next();
    }),
  );

  // 4) 出错
  ctx.effect(() =>
    ctx.on('agent/error', (payload) => {
      const agent = payload && payload.agent;
      const error = payload && payload.error;
      const message = error && (error.message || error.code) ? String(error.message || error.code) : '本轮执行出错';
      notify(ctx, sessionIdOf(agent), 'error', message).catch(() => {});
    }),
  );

  ctx.inject(['webServer'], (c) => {
    c.effect(() => {
      const sendJson = (res, status, obj) => {
        res.writeHead(status, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify(obj));
      };

      /** 宿主认证：0.2 用 connection.requestRejection，0.3 改用路由 auth，细节见 admission.js。 */
      const rejectedByHost = (req, res) => {
        const denied = admit(c, req);
        if (!denied) return false;
        sendJson(res, denied.status, { error: denied.error });
        return true;
      };

      const snapshot = () => ({
        ready: true,
        enabled: config.enabled,
        silent: config.silent,
        fired: diag.fired,
        skipped: diag.skipped,
        failed: diag.failed,
        lastAt: diag.lastAt,
        error: diag.lastError,
        script: TOAST_SCRIPT,
        available: fs.existsSync(TOAST_SCRIPT),
      });

      const state = c.webServer.register({
        kind: 'exact',
        path: '/dsh-notify/state',
        auth: 'required',
        handler: async (req, res) => {
          if (rejectedByHost(req, res)) return;
          sendJson(res, 200, snapshot());
        },
      });

      const set = c.webServer.register({
        kind: 'exact',
        path: '/dsh-notify/set',
        auth: 'required',
        handler: async (req, res) => {
          if (rejectedByHost(req, res)) return;
          if (req.method !== 'POST') {
            sendJson(res, 405, { error: 'POST only' });
            return;
          }
          const body = await readJsonBody(req);
          if (typeof body.enabled === 'boolean') config.enabled = body.enabled;
          if (typeof body.silent === 'boolean') config.silent = body.silent;
          save();
          logEvent({ kind: 'set', enabled: config.enabled, silent: config.silent });
          sendJson(res, 200, Object.assign(snapshot(), { ok: true }));
        },
      });

      /**
       * 测试通知：不带 kind 时轮流用三档声音（回复/待办/错误），方便对比。
       */
      let testCursor = 0;
      const TEST_ORDER = ['done', 'attention', 'error'];

      const test = c.webServer.register({
        kind: 'exact',
        path: '/dsh-notify/test',
        auth: 'required',
        handler: async (req, res) => {
          if (rejectedByHost(req, res)) return;
          let kind = '';
          if (req.method === 'POST') {
            const body = await readJsonBody(req);
            kind = String(body.kind || '');
          }
          if (!TEST_ORDER.includes(kind)) {
            kind = TEST_ORDER[testCursor % TEST_ORDER.length];
            testCursor += 1;
          }
          const index = TEST_ORDER.indexOf(kind) + 1;
          const result = await fireToast(
            'DeepSeek Harness · 第 ' + index + '/3 档：' + (KIND_LABEL[kind] || kind),
            config.silent
              ? '静音模式：只弹通知，不出声'
              : '这档声音对应「' + (KIND_LABEL[kind] || kind) + '」；再点一次（右键）换下一档',
            kind,
            true,
          );
          sendJson(res, 200, Object.assign(snapshot(), result, { kind, index, total: TEST_ORDER.length }));
        },
      });

      return () => {
        state();
        set();
        test();
        lastFired.clear();
      };
    });
  });
}
