import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { admit } from '../helpers/admission.js';

/**
 * Godot 工具开关（并入 dsh-dev-modes）。
 *
 * 为什么需要：`@local/godot-mcp` 注册 43 个工具，schema 约 115 KB（≈3.3 万 token），
 * 只要这些工具出现在请求里，**每一轮都要付**，跟是否调用无关。
 *
 * 做法（不用切 bundle，也不重启任何东西）：
 *   `agent.ctx.tools.restrict({ deny: 工具名 })` 只隐藏**那个会话**的工具声明，
 *   schema 展示、查找、执行一起对齐；MCP 进程照常连着，别的会话不受影响。
 *
 * 策略：游戏开发（preset=game）显示，其它预设隐藏；按钮可以强制显示/隐藏。
 * 状态：$DSH_HOME/storages/dsh-godot-mcp/state.json
 *   { "<sessionId>": { "mode": "auto" | "on" | "off", "updatedAt": 1700000000000 } }
 */

const HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
const STORE_DIR = path.join(HOME, 'storages', 'dsh-godot-mcp');
const STORE_FILE = path.join(STORE_DIR, 'state.json');
const LOG_FILE = path.join(STORE_DIR, 'requests.log');

/** 视为「需要 Godot 工具」的预设 id。 */
const GAME_PRESETS = new Set(['game']);

const MODES = new Set(['auto', 'on', 'off']);

/**
 * 兜底名单：`mcpManager.list()` 拿不到时用它。就是 Godot MCP 注册的 43 个工具。
 * deny 接受任何名字，所以列多了也无害（不存在的名字不会匹配）。
 */
const FALLBACK_TOOL_NAMES = [
  'launch_editor',
  'run_project',
  'switch_project',
  'get_debug_output',
  'stop_project',
  'take_screenshot',
  'simulate_input',
  'get_ui_elements',
  'run_script',
  'render_movie',
  'list_autoloads',
  'add_autoload',
  'remove_autoload',
  'update_autoload',
  'list_projects',
  'check_project',
  'get_project_files',
  'search_project',
  'get_scene_dependencies',
  'get_project_settings',
  'set_project_setting',
  'create_scene',
  'add_node',
  'load_sprite',
  'save_scene',
  'export_mesh_library',
  'batch_scene_operations',
  'create_resource',
  'set_resource_properties',
  'delete_nodes',
  'set_node_properties',
  'get_node_properties',
  'attach_script',
  'get_scene_tree',
  'duplicate_node',
  'move_nodes',
  'get_node_signals',
  'connect_signal',
  'disconnect_signal',
  'profile_project',
  'start_profiler',
  'stop_profiler',
  'validate',
];

const diag = {
  presetError: null,
  restrictError: null,
  toolNamesFrom: 'fallback',
  lastReason: null,
  agents: 0,
  restricted: 0,
};

let store = {};

/** agentId -> { disposer } 当前生效的隐藏记录。 */
const restrictions = new Map();
/** agentId -> 该 agent 的 scope（带 tools 服务）。 */
const scopes = new Map();

function load() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function save() {
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true });
    fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    /* 存储失败不影响功能 */
  }
}

function logEvent(entry) {
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, JSON.stringify({ t: Date.now(), ...entry }) + '\n', 'utf8');
    const stat = fs.statSync(LOG_FILE);
    if (stat.size > 200 * 1024) {
      const lines = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').slice(-200);
      fs.writeFileSync(LOG_FILE, lines.join('\n') + '\n', 'utf8');
    }
  } catch {
    /* 日志失败不影响功能 */
  }
}

function modeOf(sessionId) {
  if (!sessionId) return 'auto';
  const hit = store[sessionId];
  const mode = hit && hit.mode;
  return MODES.has(mode) ? mode : 'auto';
}

function setMode(sessionId, mode) {
  if (!sessionId || !MODES.has(mode)) return;
  store[sessionId] = { mode, updatedAt: Date.now() };
  save();
}

/** 读会话预设：优先 agentPresets，退化到会话头。 */
export function presetOf(ctx, sessionId) {
  if (!sessionId) return null;
  try {
    const sessions = ctx.get('sessions');
    const session = sessions && typeof sessions.get === 'function' ? sessions.get(sessionId) : undefined;
    if (!session) return null;
    const presets = ctx.get('agentPresets');
    if (presets && typeof presets.presetForSession === 'function') {
      const recorded = presets.presetForSession(session);
      if (recorded) return recorded;
    }
    return (session.header && session.header.agentPreset) || null;
  } catch (err) {
    diag.presetError = String((err && err.message) || err);
    return null;
  }
}

/** 纯函数：给定模式与预设，算这个会话该不该看到 Godot 工具。 */
export function desiredFor(mode, preset) {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return GAME_PRESETS.has(preset);
}

/** 尽量从 MCP 管理器读真实工具名，读不到用兜底名单。 */
function godotToolNames(ctx) {
  try {
    const manager = ctx.get('mcpManager');
    const servers = manager && typeof manager.list === 'function' ? manager.list() : null;
    for (const server of servers || []) {
      const name = String(server && (server.name || server.serverName || server.id) || '');
      if (!name.toLowerCase().includes('godot')) continue;
      const tools = server.tools || server.toolNames || [];
      const names = tools
        .map((tool) => (typeof tool === 'string' ? tool : tool && tool.name))
        .filter((tool) => typeof tool === 'string' && tool);
      if (names.length) {
        diag.toolNamesFrom = 'mcpManager:' + name;
        return names;
      }
    }
  } catch (err) {
    diag.restrictError = String((err && err.message) || err);
  }
  diag.toolNamesFrom = 'fallback';
  return FALLBACK_TOOL_NAMES;
}

/** 让某个会话的显示状态与目标一致。幂等。 */
function syncAgent(ctx, sessionId, reason) {
  const scope = scopes.get(sessionId);
  if (!scope) {
    logEvent({ kind: 'skip', reason: 'no-scope-yet', sessionId, known: scopes.size });
    return;
  }
  const preset = presetOf(ctx, sessionId);
  const mode = modeOf(sessionId);
  const want = desiredFor(mode, preset);
  const active = restrictions.get(sessionId);
  diag.lastReason = reason;

  if (want && active) {
    try {
      active.disposer();
    } catch {
      /* 已经失效就算了 */
    }
    restrictions.delete(sessionId);
    diag.restricted = restrictions.size;
    logEvent({ kind: 'show', reason, sessionId, preset, mode });
    return;
  }
  if (!want && !active) {
    const tools = scope.tools;
    if (!tools || typeof tools.restrict !== 'function') {
      diag.restrictError = 'agent scope has no tools service';
      logEvent({ kind: 'skip', reason: 'no-tools-service', sessionId });
      return;
    }
    const deny = godotToolNames(ctx);
    try {
      const disposer = tools.restrict({ deny });
      restrictions.set(sessionId, { disposer });
      diag.restricted = restrictions.size;
      diag.restrictError = null;
      logEvent({ kind: 'hide', reason, sessionId, preset, mode, count: deny.length, source: diag.toolNamesFrom });
    } catch (err) {
      diag.restrictError = String((err && err.message) || err);
      logEvent({ kind: 'restrict-failed', sessionId, error: diag.restrictError });
    }
  }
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
  store = load();

  // 每个 agent 的 scope 里挂一次隐藏；agent 销毁时跟着消失。
  ctx.effect(() =>
    ctx.on('agent/created', function (payload) {
      const agent = (payload && payload.agent) || payload;
      const id = agent && (agent.id || agent);
      if (!id) return;
      const scope = this && this.tools ? this : agent.ctx;
      if (!scope) {
        logEvent({
          kind: 'no-scope',
          sessionId: String(id),
          thisType: typeof this,
          thisKeys: this ? Object.keys(this).slice(0, 25) : null,
          hasThisTools: Boolean(this && this.tools),
          agentKeys: agent ? Object.keys(agent).slice(0, 25) : null,
          hasAgentCtx: Boolean(agent && agent.ctx),
        });
        return;
      }
      scopes.set(String(id), scope);
      diag.agents = scopes.size;
      logEvent({ kind: 'scope', sessionId: String(id), hasTools: Boolean(scope.tools) });
      syncAgent(ctx, String(id), 'session-created');
    }),
  );

  // 用户发消息 / 切模式后重新对齐（预设可能到这一步才确定）。
  ctx.effect(() =>
    ctx.on('api-session/activity', (sessionId) => {
      if (typeof sessionId === 'string' && sessionId) syncAgent(ctx, sessionId, 'activity');
    }),
  );

  ctx.inject(['agents'], (c) => {
    try {
      const live = c.agents.list() || [];
      diag.agents = live.length;
      const presets = ctx.get('agentPresets');
      for (const agent of live) {
        const id = agent && (agent.id || agent);
        if (!id) continue;
        let scope = null;
        let via = 'none';
        try {
          if (agent && agent.ctx && agent.ctx.tools) {
            scope = agent.ctx;
            via = 'agent.ctx';
          } else if (presets && typeof presets.serviceFor === 'function') {
            const service = presets.serviceFor(agent, 'tools');
            if (service) {
              scope = { tools: service };
              via = 'serviceFor';
            }
          }
        } catch (err) {
          diag.presetError = String((err && err.message) || err);
        }
        if (scope) {
          scopes.set(String(id), scope);
          logEvent({ kind: 'scope-adopted', sessionId: String(id), via });
          // 加载后立刻按预设对齐一次，不依赖浏览器轮询。
          syncAgent(ctx, String(id), 'startup');
        } else if (!diag.agentShapeLogged) {
          diag.agentShapeLogged = true;
          logEvent({
            kind: 'agent-shape',
            keys: agent ? Object.keys(agent).slice(0, 30) : null,
            hasCtx: Boolean(agent && agent.ctx),
            hasCtxTools: Boolean(agent && agent.ctx && agent.ctx.tools),
            hasServiceFor: Boolean(presets && typeof presets.serviceFor === 'function'),
          });
        }
      }
    } catch (err) {
      diag.presetError = String((err && err.message) || err);
    }
  });

  ctx.inject(['webServer'], (c) => {
    c.effect(() => {
      const sendJson = (res, status, obj) => {
        res.writeHead(status, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify(obj));
      };

      /**
       * 宿主认证：0.2 用 `connection.requestRejection`；0.3 改用路由上的 `auth: 'required'`，
       * 判定细节在 helpers/admission.js。
       */
      const rejectedByHost = (req, res) => {
        const denied = admit(c, req);
        if (!denied) return false;
        sendJson(res, denied.status, { error: denied.error });
        return true;
      };

      const snapshot = (sessionId) => {
        const preset = presetOf(c, sessionId);
        const mode = modeOf(sessionId);
        const hidden = restrictions.has(sessionId);
        return {
          sessionId: sessionId || null,
          preset,
          mode,
          enabled: !hidden,
          desired: desiredFor(mode, preset),
          ready: scopes.has(sessionId),
          scopeKnown: scopes.has(sessionId),
          agents: scopes.size,
          bundle: '@local/godot-mcp',
          error: diag.restrictError || diag.presetError || null,
        };
      };

      const state = c.webServer.register({
        kind: 'exact',
        path: '/dsh-godot-mcp/state',
        auth: 'required',
        handler: async (req, res) => {
          if (rejectedByHost(req, res)) return;
          const url = new URL(req.url || '/', 'http://127.0.0.1');
          const sessionId = url.searchParams.get('sessionId') || '';
          if (sessionId) syncAgent(c, sessionId, 'poll');
          sendJson(res, 200, snapshot(sessionId));
        },
      });

      const set = c.webServer.register({
        kind: 'exact',
        path: '/dsh-godot-mcp/set',
        auth: 'required',
        handler: async (req, res) => {
          if (rejectedByHost(req, res)) return;
          if (req.method !== 'POST') {
            sendJson(res, 405, { error: 'POST only' });
            return;
          }
          const body = await readJsonBody(req);
          const sessionId = String(body.sessionId || '');
          const mode = String(body.mode || '');
          if (!sessionId) {
            sendJson(res, 400, { error: 'sessionId required' });
            return;
          }
          if (!MODES.has(mode)) {
            sendJson(res, 400, { error: 'mode must be auto | on | off' });
            return;
          }
          setMode(sessionId, mode);
          logEvent({ kind: 'set', sessionId, mode });
          syncAgent(c, sessionId, 'manual');
          sendJson(res, 200, Object.assign(snapshot(sessionId), { ok: true, application: 'applied' }));
        },
      });

      return () => {
        state();
        set();
        for (const entry of restrictions.values()) {
          try {
            entry.disposer();
          } catch {
            /* ignore */
          }
        }
        restrictions.clear();
        scopes.clear();
      };
    });
  });
}
