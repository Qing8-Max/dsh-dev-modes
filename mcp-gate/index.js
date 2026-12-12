import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { admit } from '../helpers/admission.js';

/**
 * MCP 工具开关（并入 dsh-dev-modes）。
 *
 * 为什么需要：MCP 服务器注册的工具 schema **每一轮请求都要带**，跟是否调用无关。
 * Godot 43 个工具约 3.3 万 token，Blender 9 个约 4 千 token。开着就是每轮都付。
 *
 * 做法（不切 bundle、不重启任何东西）：
 *   `agent.ctx.tools.restrict({ deny: 工具名 })` 只隐藏**那个会话**的工具声明，
 *   schema 展示、查找、执行一起对齐；MCP 进程照常连着，别的会话不受影响。
 *
 * 策略：游戏开发（preset=game）显示，其它预设隐藏；按钮可以逐会话强制显示/隐藏。
 * 状态：$DSH_HOME/storages/dsh-mcp-gate/state.json
 *   { "<sessionId>": { "godot": "auto|on|off", "blender": "auto|on|off" } }
 */

const HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
const STORE_DIR = path.join(HOME, 'storages', 'dsh-mcp-gate');
const STORE_FILE = path.join(STORE_DIR, 'state.json');
const LOG_FILE = path.join(STORE_DIR, 'requests.log');

/** 旧版（只做 Godot 时）的状态文件，首次加载时迁移过来。 */
const LEGACY_FILE = path.join(HOME, 'storages', 'dsh-godot-mcp', 'state.json');

/** 显示这些 MCP 工具的预设。 */
const SHOW_PRESETS = new Set(['game']);

const MODES = new Set(['auto', 'on', 'off']);

/**
 * 两个可开关的 MCP。`fallback` 是 `mcpManager.list()` 读不到工具名时的兜底名单；
 * `deny` 接受任何名字，列多了也无害。
 */
const SERVERS = [
  {
    id: 'godot',
    label: 'Godot 工具',
    bundle: '@local/godot-mcp',
    tokenHint: '≈3.3 万 token/轮',
    fallback: [
      'launch_editor', 'run_project', 'switch_project', 'get_debug_output', 'stop_project',
      'take_screenshot', 'simulate_input', 'get_ui_elements', 'run_script', 'render_movie',
      'list_autoloads', 'add_autoload', 'remove_autoload', 'update_autoload', 'list_projects',
      'check_project', 'get_project_files', 'search_project', 'get_scene_dependencies',
      'get_project_settings', 'set_project_setting', 'create_scene', 'add_node', 'load_sprite',
      'save_scene', 'export_mesh_library', 'batch_scene_operations', 'create_resource',
      'set_resource_properties', 'delete_nodes', 'set_node_properties', 'get_node_properties',
      'attach_script', 'get_scene_tree', 'duplicate_node', 'move_nodes', 'get_node_signals',
      'connect_signal', 'disconnect_signal', 'profile_project', 'start_profiler',
      'stop_profiler', 'validate',
    ],
  },
  {
    id: 'blender',
    label: 'Blender 工具',
    bundle: 'dsh-blender-mcp-bridge',
    tokenHint: '≈4 千 token/轮',
    fallback: [
      'blender_mcp_capture',
      'blender_mcp_exec',
      'blender_mcp_helper',
      'blender_mcp_helpers',
      'blender_mcp_inspect',
      'blender_mcp_render',
      'blender_mcp_render_status',
      'blender_mcp_snapshot',
      'blender_mcp_status',
    ],
  },
];

const diag = {
  presetError: null,
  restrictError: null,
  agents: 0,
  restricted: 0,
};

let store = {};

/** `${agentId}|${serverId}` -> disposer */
const restrictions = new Map();
/** agentId -> 该 agent 的 scope（带 tools 服务） */
const scopes = new Map();

function load() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    /* 没有就试旧文件 */
  }
  try {
    const legacy = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
    const migrated = {};
    for (const [sessionId, value] of Object.entries(legacy || {})) {
      if (value && typeof value.mode === 'string') migrated[sessionId] = { godot: value.mode };
      else if (value && typeof value === 'object') migrated[sessionId] = value;
    }
    return migrated;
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

function modeOf(sessionId, serverId) {
  if (!sessionId) return 'auto';
  const hit = store[sessionId];
  const mode = hit && hit[serverId];
  return MODES.has(mode) ? mode : 'auto';
}

function setMode(sessionId, serverId, mode) {
  if (!sessionId || !MODES.has(mode)) return;
  const current = store[sessionId] && typeof store[sessionId] === 'object' ? store[sessionId] : {};
  store[sessionId] = Object.assign({}, current, { [serverId]: mode, updatedAt: Date.now() });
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

/** 纯函数：给定模式与预设，算这个会话该不该看到这些工具。 */
export function desiredFor(mode, preset) {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return SHOW_PRESETS.has(preset);
}

/** 尽量从 MCP 管理器读真实工具名，读不到用兜底名单。 */
function toolNames(ctx, server) {
  try {
    const manager = ctx.get('mcpManager');
    const servers = manager && typeof manager.list === 'function' ? manager.list() : null;
    for (const entry of servers || []) {
      const name = String(entry && (entry.name || entry.serverName || entry.id) || '').toLowerCase();
      if (!name.includes(server.id)) continue;
      const tools = entry.tools || entry.toolNames || [];
      const names = tools
        .map((tool) => (typeof tool === 'string' ? tool : tool && tool.name))
        .filter((tool) => typeof tool === 'string' && tool);
      if (names.length) return { names, source: 'mcpManager:' + name };
    }
  } catch (err) {
    diag.restrictError = String((err && err.message) || err);
  }
  return { names: server.fallback, source: 'fallback' };
}

/** 让某个会话在某组工具上的状态与目标一致。幂等。 */
function syncAgent(ctx, sessionId, server, reason) {
  const scope = scopes.get(sessionId);
  if (!scope) return;
  const key = sessionId + '|' + server.id;
  const preset = presetOf(ctx, sessionId);
  const mode = modeOf(sessionId, server.id);
  const want = desiredFor(mode, preset);
  const active = restrictions.get(key);

  if (want && active) {
    try {
      active();
    } catch {
      /* 已经失效就算了 */
    }
    restrictions.delete(key);
    diag.restricted = restrictions.size;
    logEvent({ kind: 'show', server: server.id, reason, sessionId, preset, mode });
    return;
  }
  if (!want && !active) {
    const tools = scope.tools;
    if (!tools || typeof tools.restrict !== 'function') {
      logEvent({ kind: 'skip', server: server.id, reason: 'no-tools-service', sessionId });
      return;
    }
    const { names, source } = toolNames(ctx, server);
    try {
      const disposer = tools.restrict({ deny: names });
      restrictions.set(key, disposer);
      diag.restricted = restrictions.size;
      diag.restrictError = null;
      logEvent({ kind: 'hide', server: server.id, reason, sessionId, preset, mode, count: names.length, source });
    } catch (err) {
      diag.restrictError = String((err && err.message) || err);
      logEvent({ kind: 'restrict-failed', server: server.id, sessionId, error: diag.restrictError });
    }
  }
}

function syncAll(ctx, sessionId, reason) {
  for (const server of SERVERS) syncAgent(ctx, sessionId, server, reason);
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

  ctx.effect(() =>
    ctx.on('agent/created', function (payload) {
      const agent = (payload && payload.agent) || payload;
      const id = agent && (agent.id || agent);
      if (!id) return;
      const scope = this && this.tools ? this : agent.ctx;
      if (!scope) {
        logEvent({ kind: 'no-scope', sessionId: String(id) });
        return;
      }
      scopes.set(String(id), scope);
      diag.agents = scopes.size;
      syncAll(ctx, String(id), 'session-created');
    }),
  );

  ctx.effect(() =>
    ctx.on('api-session/activity', (sessionId) => {
      if (typeof sessionId === 'string' && sessionId) syncAll(ctx, sessionId, 'activity');
    }),
  );

  ctx.inject(['agents'], (c) => {
    try {
      const live = c.agents.list() || [];
      diag.agents = live.length;
      for (const agent of live) {
        const id = agent && (agent.id || agent);
        if (!id) continue;
        if (agent && agent.ctx && agent.ctx.tools) {
          scopes.set(String(id), agent.ctx);
          syncAll(ctx, String(id), 'startup');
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

      /** 宿主认证：0.2 用 connection.requestRejection，0.3 改用路由 auth，细节见 admission.js。 */
      const rejectedByHost = (req, res) => {
        const denied = admit(c, req);
        if (!denied) return false;
        sendJson(res, denied.status, { error: denied.error });
        return true;
      };

      const snapshot = (sessionId) => {
        const preset = presetOf(c, sessionId);
        return {
          sessionId: sessionId || null,
          preset,
          ready: scopes.has(sessionId),
          agents: scopes.size,
          error: diag.restrictError || diag.presetError || null,
          servers: SERVERS.map((server) => {
            const mode = modeOf(sessionId, server.id);
            return {
              id: server.id,
              label: server.label,
              bundle: server.bundle,
              hint: server.tokenHint,
              mode,
              enabled: !restrictions.has(sessionId + '|' + server.id),
              desired: desiredFor(mode, preset),
            };
          }),
        };
      };

      const state = c.webServer.register({
        kind: 'exact',
        path: '/dsh-mcp-gate/state',
        auth: 'required',
        handler: async (req, res) => {
          if (rejectedByHost(req, res)) return;
          const url = new URL(req.url || '/', 'http://127.0.0.1');
          const sessionId = url.searchParams.get('sessionId') || '';
          if (sessionId) syncAll(c, sessionId, 'poll');
          sendJson(res, 200, snapshot(sessionId));
        },
      });

      const set = c.webServer.register({
        kind: 'exact',
        path: '/dsh-mcp-gate/set',
        auth: 'required',
        handler: async (req, res) => {
          if (rejectedByHost(req, res)) return;
          if (req.method !== 'POST') {
            sendJson(res, 405, { error: 'POST only' });
            return;
          }
          const body = await readJsonBody(req);
          const sessionId = String(body.sessionId || '');
          const serverId = String(body.server || '');
          const mode = String(body.mode || '');
          const server = SERVERS.find((item) => item.id === serverId);
          if (!sessionId) {
            sendJson(res, 400, { error: 'sessionId required' });
            return;
          }
          if (!server) {
            sendJson(res, 400, { error: 'server must be ' + SERVERS.map((item) => item.id).join(' | ') });
            return;
          }
          if (!MODES.has(mode)) {
            sendJson(res, 400, { error: 'mode must be auto | on | off' });
            return;
          }
          setMode(sessionId, server.id, mode);
          logEvent({ kind: 'set', sessionId, server: server.id, mode });
          syncAgent(c, sessionId, server, 'manual');
          sendJson(res, 200, Object.assign(snapshot(sessionId), { ok: true, application: 'applied' }));
        },
      });

      return () => {
        state();
        set();
        for (const disposer of restrictions.values()) {
          try {
            disposer();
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