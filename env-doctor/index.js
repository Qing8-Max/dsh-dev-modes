import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Read-only engine environment doctor (1.16.0).
 *
 * The Host exposes one authenticated, read-only GET route. It aggregates only
 * boolean/enum facts: executable presence, installed bridge/package presence,
 * root tool-name prefixes, sanitized mcpManager states, a TCP reachability
 * check for the Blender bridge, and a bounded MCP initialize probe against
 * Epic's native Unreal endpoint. It never reads sessions, never returns paths,
 * diagnostics, credentials or tool schemas, never installs/downloads anything,
 * and never calls an MCP tool.
 */

export const ROUTE_PATH = '/dsh-dev-modes/env-status';
export const UNREAL_ENDPOINT = 'http://127.0.0.1:8000/mcp';
export const DEFAULT_BLENDER_HOST = '127.0.0.1';
export const DEFAULT_BLENDER_PORT = 9876;
export const DEFAULT_UNREAL_TIMEOUT_MS = 1200;
export const DEFAULT_BLENDER_TIMEOUT_MS = 600;
export const DEFAULT_CACHE_TTL_MS = 6000;
export const ENV_DOCTOR_VERSION = '1.16.0';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MCP_STATES = new Set([
  'connected', 'connecting', 'reconnecting', 'closed', 'failed', 'disabled',
  'waiting-credentials', 'waiting-authorization', 'unknown',
]);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const isWindows = process.platform === 'win32';

function jsonResponse(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function safeReadDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function isDirectory(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function hasFileIn(dir, predicate) {
  return safeReadDir(dir).some((entry) => entry.isFile() && predicate(entry.name));
}

function hasDirectoryIn(dir, predicate) {
  return safeReadDir(dir).some((entry) => entry.isDirectory() && predicate(entry.name));
}

function findOnPath(names, env) {
  const raw = String(env.PATH || env.Path || '');
  const dirs = raw.split(path.delimiter).map((item) => item.trim().replace(/^"|"$/g, '')).filter(Boolean);
  if (!dirs.length) return false;
  const exts = isWindows
    ? String(env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').map((item) => item.trim()).filter(Boolean)
    : [''];
  for (const name of names) {
    for (const dir of dirs) {
      for (const ext of exts) {
        const candidates = isWindows && !path.extname(name)
          ? [name + ext, name + ext.toLowerCase()]
          : [name];
        for (const candidate of candidates) {
          if (isFile(path.join(dir, candidate))) return true;
        }
      }
    }
  }
  return false;
}

function envFileExists(env, keys) {
  for (const key of keys) {
    const value = env[key];
    if (typeof value === 'string' && value.trim() && isFile(value.trim().replace(/^"|"$/g, ''))) return true;
  }
  return false;
}

function driveRoots(env) {
  if (!isWindows) return ['/'];
  const roots = new Set();
  if (typeof env.SystemDrive === 'string' && /^[A-Za-z]:$/.test(env.SystemDrive)) roots.add(env.SystemDrive + '\\');
  for (const drive of ['C:', 'D:', 'E:']) roots.add(drive + '\\');
  return [...roots];
}

function steamHomes(env, roots) {
  const homes = new Set();
  for (const key of ['STEAM_PATH', 'STEAM_ROOT', 'STEAM_HOME']) {
    if (typeof env[key] === 'string' && env[key].trim()) homes.add(env[key].trim());
  }
  for (const root of roots) {
    for (const rel of ['Steam', 'SteamLibrary', 'Program Files (x86)\\Steam', 'Program Files\\Steam']) {
      const candidate = rel.startsWith('Program Files') ? path.win32.join(root, rel) : path.win32.join(root, rel);
      if (isDirectory(candidate)) homes.add(candidate);
    }
  }
  return [...homes];
}

function findGodot(env, roots) {
  if (envFileExists(env, ['GODOT_PATH', 'GODOT_BIN', 'GODOT4_PATH', 'GODOT_EXECUTABLE'])) return true;
  if (findOnPath(['godot', 'godot4', 'godot.exe', 'godot4.exe', 'godot.windows.opt.tools.64.exe'], env)) return true;
  for (const steam of steamHomes(env, roots)) {
    const base = path.join(steam, 'steamapps', 'common');
    const dirs = ['Godot Engine', 'Godot'];
    for (const name of dirs) {
      const dir = path.join(base, name);
      if (hasFileIn(dir, (file) => /^godot.*\.exe$/i.test(file))) return true;
    }
  }
  return false;
}

function findBlender(env, roots) {
  if (envFileExists(env, ['BLENDER_PATH', 'BLENDER_EXE', 'BLENDER_BIN', 'BLENDER_EXECUTABLE'])) return true;
  if (findOnPath(['blender', 'blender.exe', 'blender-launcher.exe'], env)) return true;
  for (const steam of steamHomes(env, roots)) {
    const base = path.join(steam, 'steamapps', 'common');
    if (isFile(path.join(base, 'Blender', 'blender.exe'))) return true;
  }
  const programDirs = [env.ProgramFiles, env['ProgramFiles(x86)'], ...roots.map((root) => path.win32.join(root, 'Program Files'))].filter(Boolean);
  for (const programDir of new Set(programDirs)) {
    const base = path.join(programDir, 'Blender Foundation');
    for (const entry of safeReadDir(base)) {
      if (entry.isDirectory() && isFile(path.join(base, entry.name, 'blender.exe'))) return true;
    }
  }
  return false;
}

function launcherUnrealEditors(env) {
  const programData = env.ProgramData || env.PROGRAMDATA || (isWindows ? 'C:\\ProgramData' : '');
  if (!programData) return [];
  const manifest = path.join(programData, 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat');
  try {
    const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    return (Array.isArray(parsed?.InstallationList) ? parsed.InstallationList : [])
      .filter((item) => typeof item?.InstallLocation === 'string' && (/^UE[_-]/i.test(String(item.AppName || '')) || /UnrealEngine/i.test(String(item.AppName || ''))))
      .map((item) => item.InstallLocation);
  } catch {
    return [];
  }
}

function findUnreal(env, roots) {
  const directKeys = ['UNREAL_EDITOR_PATH', 'UE_EDITOR_PATH'];
  if (envFileExists(env, directKeys)) return true;
  for (const key of ['UE_ROOT', 'UE5_ROOT', 'UNREAL_ENGINE_ROOT', 'UNREAL_ROOT']) {
    const root = env[key];
    if (typeof root === 'string' && root.trim()) {
      const base = root.trim();
      if (isFile(base)) return true;
      if (isFile(path.join(base, 'Engine', 'Binaries', 'Win64', 'UnrealEditor.exe'))) return true;
    }
  }
  const rootsToScan = new Set(launcherUnrealEditors(env));
  for (const root of roots) {
    const epic = path.win32.join(root, 'Epic');
    for (const entry of safeReadDir(epic)) {
      if (entry.isDirectory() && isFile(path.join(epic, entry.name, 'Engine', 'Binaries', 'Win64', 'UnrealEditor.exe'))) return true;
    }
    const programEpic = path.win32.join(root, 'Program Files', 'Epic Games');
    for (const entry of safeReadDir(programEpic)) {
      if (entry.isDirectory() && isFile(path.join(programEpic, entry.name, 'Engine', 'Binaries', 'Win64', 'UnrealEditor.exe'))) return true;
    }
  }
  for (const root of rootsToScan) {
    if (isFile(path.join(root, 'Engine', 'Binaries', 'Win64', 'UnrealEditor.exe'))) return true;
  }
  return false;
}

function findUnity(env, roots) {
  if (envFileExists(env, ['UNITY_EDITOR_PATH', 'UNITY_PATH', 'UNITY_EXE'])) return true;
  if (findOnPath(['Unity.exe'], env)) return true;
  for (const root of roots) {
    const hubEditors = path.win32.join(root, 'Program Files', 'Unity', 'Hub', 'Editor');
    for (const version of safeReadDir(hubEditors)) {
      if (version.isDirectory() && isFile(path.join(hubEditors, version.name, 'Editor', 'Unity.exe'))) return true;
    }
    const legacy = path.win32.join(root, 'Program Files', 'Unity', 'Editor', 'Unity.exe');
    if (isFile(legacy)) return true;
  }
  for (const key of ['ProgramFiles', 'ProgramFiles(x86)']) {
    const base = env[key];
    if (typeof base !== 'string' || !base) continue;
    const hubEditors = path.join(base, 'Unity', 'Hub', 'Editor');
    for (const version of safeReadDir(hubEditors)) {
      if (version.isDirectory() && isFile(path.join(hubEditors, version.name, 'Editor', 'Unity.exe'))) return true;
    }
    if (isFile(path.join(base, 'Unity', 'Editor', 'Unity.exe'))) return true;
  }
  return false;
}

/** Package presence is only a boolean; no package contents or paths leave the Host. */
export function packagePresent(name, env = process.env) {
  const segments = String(name).split('/');
  const bases = [path.dirname(PACKAGE_ROOT)];
  if (typeof env.DSH_PROFILE_DIR === 'string' && env.DSH_PROFILE_DIR) {
    bases.push(path.join(env.DSH_PROFILE_DIR, 'node_modules'));
  }
  for (const base of bases) {
    if (isFile(path.join(base, ...segments, 'package.json'))) return true;
  }
  return false;
}

export function readBlenderConnection(env = process.env) {
  let host = DEFAULT_BLENDER_HOST;
  let port = DEFAULT_BLENDER_PORT;
  const home = env.DSH_HOME || path.join(env.USERPROFILE || os.homedir(), '.dsh');
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(home, 'dsh-blender-mcp-bridge', 'connection.json'), 'utf8'));
    const values = parsed && typeof parsed === 'object' ? parsed.values : null;
    if (values && typeof values === 'object') {
      if (typeof values.host === 'string' && values.host.trim()) host = values.host.trim();
      if (Number.isInteger(values.port) && values.port > 0 && values.port <= 65535) port = values.port;
    }
  } catch {
    // Defaults are the bridge's documented defaults.
  }
  return { host, port };
}

/** Local filesystem facts only. Never throws; a failed sub-check simply reports false. */
export function inspectLocalEnvironment(env = process.env) {
  const roots = driveRoots(env);
  let godot = false;
  let blender = false;
  let unreal = false;
  let unity = false;
  try { godot = findGodot(env, roots); } catch { /* conservative false */ }
  try { blender = findBlender(env, roots); } catch { /* conservative false */ }
  try { unreal = findUnreal(env, roots); } catch { /* conservative false */ }
  try { unity = findUnity(env, roots); } catch { /* conservative false */ }
  return {
    engines: { godot, blender, unreal, unity },
    godotMcpInstalled: packagePresent('@local/godot-mcp', env),
    blenderBridgeInstalled: packagePresent('dsh-blender-mcp-bridge', env),
    blenderConnection: readBlenderConnection(env),
  };
}

function readRuntimeServices(c) {
  let tools = [];
  let toolsKnown = false;
  try {
    const service = c.get('tools');
    if (service && typeof service.getAll === 'function') {
      const defs = service.getAll();
      if (Array.isArray(defs)) {
        tools = defs.map((tool) => tool && tool.name).filter((name) => typeof name === 'string' && name.length > 0);
        toolsKnown = true;
      }
    }
  } catch {
    toolsKnown = false;
  }
  let mcpEntries = [];
  try {
    const manager = c.get('mcpManager');
    if (manager && typeof manager.list === 'function') {
      const list = manager.list();
      if (Array.isArray(list)) {
        mcpEntries = list.map((entry) => ({
          name: String(entry && entry.name || ''),
          state: entry && entry.status && typeof entry.status.state === 'string' ? entry.status.state : 'unknown',
        }));
      }
    }
  } catch {
    mcpEntries = [];
  }
  return { tools, toolsKnown, mcpEntries };
}

function sanitizeState(state) {
  return typeof state === 'string' && MCP_STATES.has(state) ? state : 'unknown';
}

export function managerStateFor(entries, id) {
  if (!Array.isArray(entries)) return null;
  const names = entries.map((entry) => ({ ...entry, lower: String(entry && entry.name || '').toLowerCase() }));
  let hit = names.find((entry) => entry.lower === id);
  if (!hit && id === 'unity') hit = names.find((entry) => entry.lower.includes('unity'));
  if (!hit) hit = names.find((entry) => entry.lower.includes(id));
  return hit ? sanitizeState(hit.state) : null;
}

function isUnityToolName(name) {
  if (typeof name !== 'string' || !name.startsWith('mcp__')) return false;
  const rest = name.slice(5);
  const end = rest.indexOf('__');
  if (end < 1) return false;
  const namespace = rest.slice(0, end).toLowerCase();
  return namespace === 'unity' || namespace.startsWith('unity_') || namespace.startsWith('unity-');
}

export function classifyGodot(f = {}) {
  const state = f.mcpState || null;
  if (state === 'connected') return { status: 'available', reason: null };
  if (state) {
    if (state === 'connecting' || state === 'reconnecting') return { status: 'disconnected', reason: 'mcp-connecting' };
    return { status: 'disconnected', reason: 'mcp-' + state };
  }
  if (f.toolsPresent) return { status: 'available', reason: null };
  if (f.mcpInstalled) return { status: 'disconnected', reason: 'mcp-not-ready' };
  if (!f.toolsKnown && !f.engineFound) return { status: 'unknown', reason: 'detection-incomplete' };
  if (!f.engineFound) return { status: 'not-installed', reason: 'engine-not-found' };
  return { status: 'disconnected', reason: 'mcp-not-installed' };
}

export function classifyBlender(f = {}) {
  if (f.toolsPresent) {
    if (f.tcpState === 'reachable') return { status: 'available', reason: null };
    if (f.tcpState === 'unreachable') return { status: 'disconnected', reason: 'bridge-not-listening' };
    return { status: 'unknown', reason: 'bridge-liveness-unknown' };
  }
  if (f.bridgeInstalled) return { status: 'disconnected', reason: 'mcp-not-ready' };
  if (!f.toolsKnown) return { status: 'unknown', reason: 'detection-incomplete' };
  if (f.engineFound) return { status: 'disconnected', reason: 'mcp-not-installed' };
  return { status: 'not-installed', reason: 'engine-and-bridge-not-found' };
}

export function classifyUnreal(f = {}) {
  const state = f.mcpState || null;
  if (state === 'connected' || f.probeState === 'reachable') return { status: 'available', reason: null };
  if (f.probeState === 'unreachable') {
    return { status: 'disconnected', reason: f.probeReason === 'timeout' ? 'endpoint-timeout' : 'endpoint-unreachable' };
  }
  if (state === 'connecting' || state === 'reconnecting') return { status: 'disconnected', reason: 'mcp-connecting' };
  if (f.probeState === 'unknown') return { status: 'unknown', reason: f.probeReason || 'endpoint-invalid-response' };
  if (state) return { status: 'disconnected', reason: 'mcp-not-ready' };
  if (!f.toolsKnown) return { status: 'unknown', reason: 'detection-incomplete' };
  return { status: 'disconnected', reason: 'endpoint-unreachable' };
}

export function classifyUnity(f = {}) {
  const state = f.mcpState || null;
  if (state === 'connected') return { status: 'available', reason: null };
  if (state === 'connecting' || state === 'reconnecting') return { status: 'disconnected', reason: 'mcp-connecting' };
  if (f.mcpInstalled || f.toolsPresent) return { status: 'disconnected', reason: 'mcp-not-ready' };
  if (!f.toolsKnown) return { status: 'unknown', reason: 'detection-incomplete' };
  if (f.engineFound) return { status: 'disconnected', reason: 'mcp-not-installed' };
  if (f.engineKnown === false) return { status: 'unknown', reason: 'detection-incomplete' };
  return { status: 'not-installed', reason: 'engine-not-found' };
}

const GUIDANCE = {
  godot: {
    available: {
      zh: '已就绪，无需操作。若之后不可用：确认 @local/godot-mcp 与 Godot 仍启用，再重新检测或重启 DSH。',
      en: 'Ready; nothing to do. If it stops working, confirm @local/godot-mcp and Godot are still enabled, then check again or restart DSH.',
    },
    missing: {
      zh: '手动指引：安装 Godot 4.5+，并在 DSH 插件中启用已安装的 Godot MCP（@local/godot-mcp）；确认 Godot 路径（GODOT_PATH）指向 Godot 可执行文件，然后重新检测。',
      en: 'Manual steps: install Godot 4.5+, enable the already-installed Godot MCP (@local/godot-mcp) in DSH plugins, and make sure GODOT_PATH points to the Godot executable. Then check again.',
    },
    unknown: {
      zh: '状态未能确认。手动确认 Godot MCP 已启用且 Godot 路径可执行，再重新检测；本轮不执行安装。',
      en: 'Status could not be confirmed. Verify the Godot MCP plugin is enabled and the Godot executable is reachable, then check again. Nothing is installed automatically.',
    },
  },
  blender: {
    available: {
      zh: '已就绪，无需操作。若之后断连：确认 Blender 的 MCP Add-on 仍在监听，再重新检测。',
      en: 'Ready; nothing to do. If it disconnects, confirm the Blender MCP add-on is still listening and check again.',
    },
    editor: {
      zh: '手动指引：打开 Blender（≥5.1），在 MCP Add-on 面板点 Start/开启监听（默认 127.0.0.1:9876），然后重新检测。',
      en: 'Manual steps: open Blender (>=5.1), click Start in the MCP add-on panel to listen (default 127.0.0.1:9876), then check again.',
    },
    bridge: {
      zh: '手动指引：在 DSH 插件中安装并启用 dsh-blender-mcp-bridge，并确认 Blender 已安装 MCP Add-on；启动 Add-on 监听后重新检测。',
      en: 'Manual steps: install and enable dsh-blender-mcp-bridge in DSH plugins, confirm the Blender MCP add-on is installed, start its listener, then check again.',
    },
    install: {
      zh: '手动指引：先安装 Blender（≥5.1）及 MCP Add-on，再在 DSH 插件中启用 dsh-blender-mcp-bridge；本插件不执行安装或下载。',
      en: 'Manual steps: install Blender (>=5.1) and its MCP add-on, then enable dsh-blender-mcp-bridge in DSH plugins. This plugin does not install or download anything.',
    },
    unknown: {
      zh: '状态未能确认。手动确认 Blender 已打开且 MCP Add-on 正在监听，再重新检测；本轮不执行安装。',
      en: 'Status could not be confirmed. Verify Blender is open and its MCP add-on is listening, then check again. Nothing is installed automatically.',
    },
  },
  unreal: {
    available: {
      zh: '端点已响应。UE 5.9 原生 MCP 为 Experimental；“已连接”仅表示端点可握手，不是安全或权限保证。',
      en: 'The endpoint responded. UE 5.9 native MCP is Experimental; connected only means the endpoint completed a handshake, not a security or permission guarantee.',
    },
    missing: {
      zh: '手动指引：打开 UE 5.9 工程；在 Edit > Plugins 确认 Unreal MCP（Experimental）与 All Toolsets 已启用；在 Edit > Editor Preferences > Agentic Workflows > Model Context Protocol 确认 Auto Start Server 与默认端点 127.0.0.1:8000/mcp，然后重新检测。若 DSH 先启动，可能需要重启 DSH。',
      en: 'Manual steps: open the UE 5.9 project; confirm Unreal MCP (Experimental) and All Toolsets are enabled under Edit > Plugins; under Edit > Editor Preferences > Agentic Workflows > Model Context Protocol confirm Auto Start Server and the default 127.0.0.1:8000/mcp endpoint; then check again. If DSH started first, restarting DSH may be required.',
    },
    unknown: {
      zh: '端点有响应但不像原生 Unreal MCP。确认 127.0.0.1:8000/mcp 是 UE 5.9 的 Unreal MCP（Experimental）且端口/路径未被修改，再重新检测。',
      en: 'Something answered, but not like native Unreal MCP. Confirm 127.0.0.1:8000/mcp is UE 5.9 Unreal MCP (Experimental) with its default port/path, then check again.',
    },
  },
  unity: {
    available: {
      zh: '检测到 Unity MCP 连接。本插件只做提示，不管理 Unity 的权限或工具安装。',
      en: 'A Unity MCP connection was detected. This plugin only reports status; it does not manage Unity permissions or tool installation.',
    },
    missing: {
      zh: '暂不支持自动安装 Unity 或自动接入 Unity MCP。可先仅用文件/CLI 继续；如需编辑器工具，请自行安装 Unity 与兼容的 MCP 并确认权限范围，再重新检测。',
      en: 'Auto-installing Unity or wiring Unity MCP is not supported. Continue with files/CLI only; for editor tools, install Unity and a compatible MCP yourself, verify its permission scope, then check again.',
    },
    offline: {
      zh: '检测到 Unity 编辑器，但未发现可用的 Unity MCP；暂不支持自动安装或自动接入。可先仅用文件/CLI 继续；如已手动接入 MCP，请确认它已启用后重新检测。',
      en: 'Unity Editor was detected, but no ready Unity MCP was found. Auto-installing or wiring it is not supported. Continue with files/CLI only, or enable your compatible MCP manually and check again.',
    },
  },
};

export function guidanceFor(id, status, reason, lang = 'zh') {
  const key = lang === 'en' ? 'en' : 'zh';
  if (!GUIDANCE[id]) return '';
  if (status === 'available') return GUIDANCE[id].available[key];
  if (id === 'blender') {
    if (status === 'unknown') return GUIDANCE.blender.unknown[key];
    if (status === 'not-installed') return GUIDANCE.blender.install[key];
    if (reason === 'mcp-not-installed' || reason === 'mcp-not-ready') return GUIDANCE.blender.bridge[key];
    return GUIDANCE.blender.editor[key];
  }
  if (id === 'unity') {
    return status === 'disconnected' ? GUIDANCE.unity.offline[key] : GUIDANCE.unity.missing[key];
  }
  if (status === 'unknown') return GUIDANCE[id].unknown[key];
  return GUIDANCE[id].missing[key];
}

function parseRpcMessages(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return [];
    }
  }
  const messages = [];
  for (const block of trimmed.split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
    if (!data) continue;
    try {
      const parsed = JSON.parse(data);
      if (Array.isArray(parsed)) messages.push(...parsed);
      else messages.push(parsed);
    } catch {
      // Ignore non-JSON SSE events (comments, pings, etc.).
    }
  }
  return messages;
}

/**
 * One read-only MCP initialize. No tools/list, no tools/call, no initialized
 * notification, no redirects. Returns only a classification and a fixed reason.
 */
export async function probeUnrealMcp({
  url = UNREAL_ENDPOINT,
  timeoutMs = DEFAULT_UNREAL_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchImpl !== 'function') return { state: 'unknown', reason: 'probe-unavailable' };
  const controller = new AbortController();
  let timedOut = false;
  let timer = null;
  const timeoutResult = new Promise((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      try { controller.abort(); } catch { /* ignore */ }
      resolve({ state: 'unreachable', reason: 'timeout' });
    }, Math.max(50, Number(timeoutMs) || DEFAULT_UNREAL_TIMEOUT_MS));
  });
  const work = (async () => {
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'dsh-dev-modes-env-doctor', version: ENV_DOCTOR_VERSION },
          },
        }),
        signal: controller.signal,
      });
      if (!response || !response.ok) {
        const status = response && Number.isInteger(response.status) ? response.status : 0;
        return { state: 'unknown', reason: status ? 'http-' + status : 'invalid-response' };
      }
      const text = await response.text();
      const messages = parseRpcMessages(text);
      const initialized = messages.some((message) => message
        && message.jsonrpc === '2.0'
        && message.id === 1
        && message.result && typeof message.result === 'object'
        && !message.error);
      return initialized ? { state: 'reachable', reason: null } : { state: 'unknown', reason: 'invalid-response' };
    } catch (error) {
      if (timedOut || controller.signal.aborted || (error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
        return { state: 'unreachable', reason: 'timeout' };
      }
      const code = (error && error.cause && error.cause.code) || (error && error.code) || '';
      if (code === 'UND_ERR_CONNECT_TIMEOUT') return { state: 'unreachable', reason: 'timeout' };
      return { state: 'unreachable', reason: code === 'ECONNREFUSED' ? 'refused' : 'network-error' };
    }
  })();
  // Promise.race works even if an injected fetch implementation ignores AbortSignal;
  // the real loopback attempt is aborted, and `work` handles its own late rejection.
  try {
    return await Promise.race([work, timeoutResult]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** TCP connect-only liveness check for the local Blender bridge. Sends no bytes. */
export function checkTcpReachable(host, port, timeoutMs = DEFAULT_BLENDER_TIMEOUT_MS) {
  return new Promise((resolve) => {
    if (!LOOPBACK_HOSTS.has(String(host).toLowerCase())) {
      resolve({ state: 'unknown', reason: 'non-loopback' });
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      resolve({ state: 'unknown', reason: 'invalid-port' });
      return;
    }
    let done = false;
    const socket = net.connect({ host: host === '[::1]' ? '::1' : host, port });
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ state: 'unreachable', reason: 'timeout' }), Math.max(50, Number(timeoutMs) || DEFAULT_BLENDER_TIMEOUT_MS));
    socket.once('connect', () => finish({ state: 'reachable', reason: null }));
    socket.once('error', (error) => {
      const code = error && error.code;
      finish({ state: 'unreachable', reason: code === 'ECONNREFUSED' ? 'refused' : code === 'ETIMEDOUT' ? 'timeout' : 'socket-error' });
    });
    socket.setTimeout(Math.max(50, Number(timeoutMs) || DEFAULT_BLENDER_TIMEOUT_MS), () => finish({ state: 'unreachable', reason: 'timeout' }));
  });
}

function normalizeProbeResult(result, fallbackReason) {
  if (!result || typeof result !== 'object') return { state: 'unknown', reason: 'probe-failed' };
  const state = result.state;
  if (state === 'reachable') return { state: 'reachable', reason: null };
  if (state === 'unreachable') return { state: 'unreachable', reason: result.reason === 'timeout' ? 'timeout' : 'network-error' };
  if (state === 'unknown') return { state: 'unknown', reason: typeof result.reason === 'string' && /^[a-z0-9-]{1,40}$/i.test(result.reason) ? result.reason : fallbackReason };
  return { state: 'unknown', reason: 'probe-failed' };
}

/**
 * Build the read-only doctor. Dependencies are injectable for deterministic
 * unit tests; production uses process/fs/net/fetch defaults.
 */
export function createEnvDoctor(c, options = {}) {
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const cacheTtlMs = Number.isFinite(options.cacheTtlMs) ? Math.max(0, options.cacheTtlMs) : DEFAULT_CACHE_TTL_MS;
  const unrealTimeoutMs = Number.isFinite(options.unrealTimeoutMs) ? options.unrealTimeoutMs : DEFAULT_UNREAL_TIMEOUT_MS;
  const blenderTimeoutMs = Number.isFinite(options.blenderTimeoutMs) ? options.blenderTimeoutMs : DEFAULT_BLENDER_TIMEOUT_MS;
  const unrealUrl = typeof options.unrealUrl === 'string' ? options.unrealUrl : UNREAL_ENDPOINT;
  const readRuntime = typeof options.readRuntime === 'function' ? options.readRuntime : () => readRuntimeServices(c);
  const inspectLocal = typeof options.inspectLocal === 'function' ? options.inspectLocal : () => inspectLocalEnvironment(options.env || process.env);
  const probeUnreal = typeof options.probeUnreal === 'function' ? options.probeUnreal : (args) => probeUnrealMcp(args);
  const checkTcp = typeof options.checkTcp === 'function' ? options.checkTcp : checkTcpReachable;
  const fetchImpl = options.fetchImpl;

  let cache = null;
  let inflight = null;

  async function collect() {
    const generatedAt = now();
    let runtime = { tools: [], toolsKnown: false, mcpEntries: [] };
    try {
      const value = await readRuntime();
      if (value && typeof value === 'object') runtime = value;
    } catch {
      runtime = { tools: [], toolsKnown: false, mcpEntries: [] };
    }
    let local = { engines: {}, godotMcpInstalled: false, blenderBridgeInstalled: false, blenderConnection: null };
    try {
      const value = await inspectLocal();
      if (value && typeof value === 'object') local = value;
    } catch {
      local = { engines: {}, godotMcpInstalled: false, blenderBridgeInstalled: false, blenderConnection: null, unavailable: true };
    }

    const tools = Array.isArray(runtime.tools) ? runtime.tools : [];
    const toolsKnown = runtime.toolsKnown === true;
    const entries = Array.isArray(runtime.mcpEntries) ? runtime.mcpEntries : [];
    const engines = local.engines && typeof local.engines === 'object' ? local.engines : {};
    const engine = {
      godot: engines.godot === true,
      blender: engines.blender === true,
      unreal: engines.unreal === true,
      unity: engines.unity === true,
    };
    const present = {
      godot: tools.some((name) => typeof name === 'string' && name.startsWith('mcp__godot__')),
      blender: tools.some((name) => typeof name === 'string' && name.startsWith('blender_mcp_')),
      unreal: tools.some((name) => typeof name === 'string' && name.startsWith('mcp__unreal__')),
      unity: tools.some(isUnityToolName),
    };
    const godotState = managerStateFor(entries, 'godot');
    const blenderState = managerStateFor(entries, 'blender');
    const unrealState = managerStateFor(entries, 'unreal');
    const unityState = managerStateFor(entries, 'unity');
    const unityManagerPresent = entries.some((entry) => String(entry && entry.name || '').toLowerCase().includes('unity'));
    const bridgeInstalled = local.blenderBridgeInstalled === true || present.blender;
    const godotMcpInstalled = local.godotMcpInstalled === true || present.godot || Boolean(godotState);
    const unityMcpInstalled = present.unity || unityManagerPresent || Boolean(unityState);

    let bridgeProbe = { state: 'unknown', reason: 'not-probed' };
    if (bridgeInstalled || present.blender) {
      const conn = local.blenderConnection && typeof local.blenderConnection === 'object'
        ? local.blenderConnection
        : { host: DEFAULT_BLENDER_HOST, port: DEFAULT_BLENDER_PORT };
      try {
        bridgeProbe = normalizeProbeResult(await checkTcp(conn.host, conn.port, blenderTimeoutMs), 'probe-failed');
      } catch {
        bridgeProbe = { state: 'unknown', reason: 'probe-failed' };
      }
    }

    let unrealProbe = { state: 'unknown', reason: 'probe-failed' };
    try {
      const result = await probeUnreal({ url: unrealUrl, timeoutMs: unrealTimeoutMs, ...(fetchImpl ? { fetchImpl } : {}) });
      unrealProbe = normalizeProbeResult(result, 'invalid-response');
    } catch {
      unrealProbe = { state: 'unknown', reason: 'probe-failed' };
    }

    const g = classifyGodot({ engineFound: engine.godot, mcpInstalled: godotMcpInstalled, toolsPresent: present.godot, toolsKnown, mcpState: godotState });
    const b = classifyBlender({ engineFound: engine.blender, bridgeInstalled, toolsPresent: present.blender, toolsKnown, tcpState: bridgeProbe.state });
    const u = classifyUnreal({ engineFound: engine.unreal, toolsPresent: present.unreal, toolsKnown, mcpState: unrealState, probeState: unrealProbe.state, probeReason: unrealProbe.reason });
    const y = classifyUnity({ engineFound: engine.unity, engineKnown: local.unavailable !== true, mcpInstalled: unityMcpInstalled, toolsPresent: present.unity, toolsKnown, mcpState: unityState });

    const common = (id, classified) => ({
      id,
      status: classified.status,
      reason: classified.reason,
      installable: false,
      manualOnly: true,
      guidance: {
        zh: guidanceFor(id, classified.status, classified.reason, 'zh'),
        en: guidanceFor(id, classified.status, classified.reason, 'en'),
      },
    });
    const dependencies = [
      {
        ...common('godot', g),
        name: 'Godot MCP',
        installed: engine.godot || godotMcpInstalled || present.godot,
        engineFound: engine.godot,
        mcpInstalled: godotMcpInstalled,
        toolsPresent: present.godot,
        toolsKnown,
        mcpState: godotState,
      },
      {
        ...common('blender', b),
        name: 'Blender MCP',
        installed: engine.blender || bridgeInstalled || present.blender,
        engineFound: engine.blender,
        bridgeInstalled,
        toolsPresent: present.blender,
        toolsKnown,
        mcpState: blenderState,
        bridgeReachable: bridgeProbe.state === 'reachable',
        bridgeProbe: bridgeProbe.state,
      },
      {
        ...common('unreal', u),
        name: 'Unreal MCP',
        installed: engine.unreal || present.unreal || u.status === 'available',
        engineFound: engine.unreal,
        toolsPresent: present.unreal,
        toolsKnown,
        mcpState: unrealState,
        endpointReachable: unrealProbe.state === 'reachable',
        endpointProbe: unrealProbe.state,
        experimental: true,
      },
      {
        ...common('unity', y),
        name: 'Unity',
        installed: engine.unity || unityMcpInstalled,
        engineFound: engine.unity,
        mcpInstalled: unityMcpInstalled,
        toolsPresent: present.unity,
        toolsKnown,
        mcpState: unityState,
      },
    ];
    return {
      ok: true,
      schemaVersion: 1,
      generatedAt,
      readOnly: true,
      autoInstall: false,
      cacheTtlMs,
      dependencies,
    };
  }

  async function getStatus({ fresh = false } = {}) {
    const at = now();
    if (!fresh && cache && at < cache.expiresAt) return cache.value;
    if (inflight) return inflight;
    const pending = collect().then((value) => {
      cache = { expiresAt: now() + cacheTtlMs, value };
      return value;
    }).finally(() => {
      if (inflight === pending) inflight = null;
    });
    inflight = pending;
    return pending;
  }

  return { getStatus };
}

/**
 * Fetch-API resource for the authenticated route. GET/HEAD only; any other
 * method is rejected before touching a probe. ?fresh=1 bypasses the short cache.
 */
export function createEnvDoctorResource(c, options = {}) {
  const doctor = options.doctor || createEnvDoctor(c, options);
  return async (request) => {
    const method = String(request && request.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return jsonResponse(405, { ok: false, error: 'METHOD_NOT_ALLOWED' }, { allow: 'GET, HEAD' });
    }
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return jsonResponse(400, { ok: false, error: 'INVALID_REQUEST_URL' });
    }
    try {
      const payload = await doctor.getStatus({ fresh: url.searchParams.get('fresh') === '1' });
      return jsonResponse(200, payload);
    } catch {
      try { c.logger?.warn?.('dsh-dev-modes: environment status check failed'); } catch { /* best effort */ }
      return jsonResponse(500, { ok: false, error: 'STATUS_UNAVAILABLE' });
    }
  };
}

export function apply(ctx) {
  ctx.inject(['webServer'], (w) => {
    const resource = createEnvDoctorResource(w);
    w.effect(() => w.webServer.register({
      kind: 'exact',
      path: ROUTE_PATH,
      auth: 'required',
      resource: async (request) => resource(request),
    }), 'dsh-dev-modes: env doctor route');
  });
}
