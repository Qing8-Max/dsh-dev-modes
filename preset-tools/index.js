import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Per-preset trimming of inherited tools (dsh-dev-modes).
 *
 * Host bundles installed in the desktop profile register their tools globally,
 * so every preset inherits them unless it restricts them. `tools.restrict()`
 * on the agent scope masks only inherited registrations for that session; the
 * preset scope's own read/analysis tools stay visible.
 *
 * Policies are deliberately conservative: remove only tools that the mode
 * never declared and cannot use safely or usefully. In 1.11.0 the game main
 * preset is a coordinator: its final tool view is an explicit allowlist of
 * `subagent` and `ask_user_question`, so it cannot do hands-on work even when
 * the host adds new tools. Godot/Blender MCP tool gating stays in mcp-gate;
 * their host-level prompt sections are withdrawn here per role: swe/discuss
 * and the game coordinator lose all engine guidance, game-programmer keeps
 * only Godot guidance, game-artist keeps only Blender guidance, the optional
 * game-tech-artist keeps Godot+Blender, the Unity programmer loses all engine
 * guidance, game-ue-programmer keeps only native Unreal guidance, and the
 * 1.18.1 game-qa is a strictly budgeted smoke-test leaf: 5 core read/execute
 * tools (no skill) + 8 essential Godot MCP test tools = 13, with all MCP
 * guidance withdrawn. game-ue-tech-artist keeps Blender + native Unreal
 * guidance only; both are strictly allowlisted leaves. Generic MCP resource
 * guidance is withdrawn wherever the resource tools are denied.
 */

const HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
const LOG_FILE = path.join(HOME, 'storages', 'dsh-mcp-gate', 'preset-tools.log');

/** Godot MCP tool names (fallback set mirrored from mcp-gate; deny accepts any name). */
const GODOT_MCP_TOOLS = [
  'mcp__godot__launch_editor', 'mcp__godot__run_project', 'mcp__godot__switch_project',
  'mcp__godot__get_debug_output', 'mcp__godot__stop_project', 'mcp__godot__take_screenshot',
  'mcp__godot__simulate_input', 'mcp__godot__get_ui_elements', 'mcp__godot__run_script',
  'mcp__godot__render_movie', 'mcp__godot__list_autoloads', 'mcp__godot__add_autoload',
  'mcp__godot__remove_autoload', 'mcp__godot__update_autoload', 'mcp__godot__list_projects',
  'mcp__godot__check_project', 'mcp__godot__get_project_files', 'mcp__godot__search_project',
  'mcp__godot__get_scene_dependencies', 'mcp__godot__get_project_settings',
  'mcp__godot__set_project_setting', 'mcp__godot__create_scene', 'mcp__godot__add_node',
  'mcp__godot__load_sprite', 'mcp__godot__save_scene', 'mcp__godot__export_mesh_library',
  'mcp__godot__batch_scene_operations', 'mcp__godot__create_resource',
  'mcp__godot__set_resource_properties', 'mcp__godot__delete_nodes',
  'mcp__godot__set_node_properties', 'mcp__godot__get_node_properties',
  'mcp__godot__attach_script', 'mcp__godot__get_scene_tree', 'mcp__godot__duplicate_node',
  'mcp__godot__move_nodes', 'mcp__godot__get_node_signals', 'mcp__godot__connect_signal',
  'mcp__godot__disconnect_signal', 'mcp__godot__profile_project',
  'mcp__godot__start_profiler', 'mcp__godot__stop_profiler', 'mcp__godot__validate',
];

/** Blender MCP tool names (fallback set mirrored from mcp-gate). */
const BLENDER_MCP_TOOLS = [
  'blender_mcp_capture', 'blender_mcp_exec', 'blender_mcp_helper', 'blender_mcp_helpers',
  'blender_mcp_inspect', 'blender_mcp_render', 'blender_mcp_render_status',
  'blender_mcp_snapshot', 'blender_mcp_status',
];

/**
 * 1.15.0: only the 4 tool names verified from Epic's native Unreal MCP
 * tools/list. Never add guessed Unreal tool names here.
 */
const UNREAL_NATIVE_TOOLS = [
  'mcp__unreal__list_toolsets',
  'mcp__unreal__describe_toolsets',
  'mcp__unreal__describe_tools',
  'mcp__unreal__call_tool',
];

/**
 * 1.18.1 game-qa: the minimal 8-tool Godot test subset (5 core tools + these 8 = 13).
 * The 1.18.0 exploratory tools (launch_editor, switch_project, list_projects, render_movie,
 * simulate_input, profile_project/start_profiler/stop_profiler, get_project_files/search_project,
 * get_project_settings, get_scene_dependencies, get_node_properties/signals, list_autoloads)
 * and all write/edit/arbitrary-script tools are intentionally excluded to keep QA bounded.
 */
const GAME_QA_GODOT_TOOLS = Object.freeze([
  'mcp__godot__check_project',
  'mcp__godot__validate',
  'mcp__godot__run_project',
  'mcp__godot__stop_project',
  'mcp__godot__get_debug_output',
  'mcp__godot__take_screenshot',
  'mcp__godot__get_ui_elements',
  'mcp__godot__get_scene_tree',
]);

/**
 * 1.13.0 leaf roles (Unity C# / Unreal UE). Core file/pwsh/skill tools
 * stay allowed; everything coordination/CUA/terminal/web/admin and all existing
 * Godot/Blender MCP fallback names are denied (defense in depth even alongside
 * mcp-gate's role mapping). Unity also denies the 4 native Unreal names; UE
 * keeps them via allowlist (and mcp-gate maps unreal only to game-ue-programmer).
 */
const UNITY_UE_PROGRAMMER_DENY = Object.freeze([
  // Leaf worker: no delegation or team coordination.
  'subagent', 'subagent_fork', 'workflow', 'ralph',
  'send_message', 'list_agents', 'wait_agent', 'list_subagent_models',
  // Goal/todo/timeline/cross-session history/worktree state belongs to the lead.
  'create_goal', 'get_goal', 'update_goal', 'todo_write',
  'timeline_pull', 'timeline_read', 'timeline_reply', 'timeline_tasks', 'timeline_tree',
  'enter_worktree', 'exit_worktree',
  'session_search', 'session_trace', 'session_event_search', 'session_event_read', 'session_event_trace',
  // A worker reports back through its final answer: no direct user channel or deliverable publishing.
  'ask_user_question', 'present',
  // No generic MCP resources, web or admin/schedule/plugin tools.
  'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource',
  'web_search', 'web_fetch',
  'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view',
  'plugin_manager', 'plugin_market', 'plugin_install', 'plugin_list', 'plugin_search', 'plugin_remove', 'plugin_info',
  // No CUA, terminal, alternate shell or background job control.
  'cua', 'cua_run_code',
  'terminal_open', 'terminal_send', 'terminal_read', 'terminal_signal', 'terminal_close', 'terminal_list',
  'user_terminal_list', 'user_terminal_read',
  'fl_bash',
  'job_kill', 'job_list', 'job_output',
  // Existing Godot/Blender MCP tools must never leak into Unity/UE scaffold roles.
  ...GODOT_MCP_TOOLS, ...BLENDER_MCP_TOOLS,
]);

/**
 * 1.18.1 independent QA leaf: copies the coordination/CUA/terminal/web/admin
 * deny baseline, adds write/edit/apply_patch/bash/skill denial, keeps only the
 * GAME_QA_GODOT_TOOLS subset of Godot, and denies all Blender/Unreal tools.
 * PRESET_ALLOW is still the final visibility fence; this list is defense in depth.
 */
const GAME_QA_DENY = Object.freeze([
  ...UNITY_UE_PROGRAMMER_DENY.filter((name) => !GODOT_MCP_TOOLS.includes(name) && !BLENDER_MCP_TOOLS.includes(name)),
  'bash', 'write', 'edit', 'apply_patch', 'skill',
  ...GODOT_MCP_TOOLS.filter((name) => !GAME_QA_GODOT_TOOLS.includes(name)),
  ...BLENDER_MCP_TOOLS,
  ...UNREAL_NATIVE_TOOLS,
]);

/**
 * 1.18.0 Blender <-> Unreal technical-art leaf: coordination/CUA/terminal/web/admin
 * and Godot are denied; Blender + native Unreal MCP stay allowed through the
 * strict PRESET_ALLOW list. No bash; core write/edit/apply_patch remain for assets/doc work.
 */
const UE_TECH_ARTIST_DENY = Object.freeze([
  ...UNITY_UE_PROGRAMMER_DENY.filter((name) => !GODOT_MCP_TOOLS.includes(name) && !BLENDER_MCP_TOOLS.includes(name)),
  'bash',
  ...GODOT_MCP_TOOLS,
]);

/** Names are intentionally listed even when a platform lacks some of them; deny accepts any name. */
export const PRESET_DENY = Object.freeze({
  swe: Object.freeze([
    'ralph',
    'list_mcp_resources',
    'list_mcp_resource_templates',
    'read_mcp_resource',
    // 1.8.0: optional non-core workflow/planning/terminal/query tools removed from swe only.
    'workflow',
    'timeline_tasks', 'timeline_read', 'timeline_tree', 'timeline_reply', 'timeline_pull',
    'fl_bash',
    'update_goal', 'create_goal', 'get_goal',
    'enter_worktree', 'exit_worktree',
    'session_search', 'session_event_search', 'session_event_read', 'session_event_trace', 'session_trace',
    'terminal_open', 'terminal_send', 'terminal_read', 'terminal_signal', 'terminal_close', 'terminal_list',
    // 1.15.0: native Unreal MCP tools are only for game-ue-programmer; never expose to swe.
    ...UNREAL_NATIVE_TOOLS,
  ]),
  // 1.11.0: game main session is the coordinator. Every hands-on/engine/desktop/
  // state/delegation-extra tool is denied; PRESET_ALLOW below additionally
  // restricts the final host view to `subagent` and `ask_user_question`.
  game: Object.freeze([
    // Direct file, shell, web and skill work (workers own these).
    'read', 'read_image', 'write', 'edit', 'apply_patch', 'glob', 'grep',
    'pwsh', 'bash', 'fl_bash', 'skill', 'web_search', 'web_fetch', 'present',
    // Direct engine MCP tools: the coordinator never operates Godot, Blender or Unreal.
    ...GODOT_MCP_TOOLS, ...BLENDER_MCP_TOOLS, ...UNREAL_NATIVE_TOOLS,
    // Desktop control, terminals and background jobs.
    'cua', 'cua_run_code', 'user_terminal_list', 'user_terminal_read',
    'terminal_open', 'terminal_send', 'terminal_read', 'terminal_signal', 'terminal_close', 'terminal_list',
    'job_kill', 'job_list', 'job_output',
    // Delegation extras and team coordination (only `subagent` stays allowed).
    'subagent_fork', 'workflow', 'ralph',
    'send_message', 'list_agents', 'wait_agent', 'list_subagent_models',
    // Goals, todo, timeline, worktrees and cross-session querying.
    'create_goal', 'get_goal', 'update_goal', 'todo_write',
    'timeline_pull', 'timeline_read', 'timeline_reply', 'timeline_tasks', 'timeline_tree',
    'enter_worktree', 'exit_worktree',
    'session_search', 'session_trace', 'session_event_search', 'session_event_read', 'session_event_trace',
    // Generic MCP resources and external scheduler/plugin management tools.
    'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource',
    'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view',
    'plugin_manager', 'plugin_market', 'plugin_install', 'plugin_list', 'plugin_search', 'plugin_remove', 'plugin_info',
  ]),
  discuss: Object.freeze([
    // Filesystem and command execution: a read-only discussion must not mutate the system.
    'write', 'edit', 'apply_patch', 'pwsh', 'bash', 'fl_bash',
    'cua_run_code',
    'terminal_open', 'terminal_send', 'terminal_read', 'terminal_signal', 'terminal_close', 'terminal_list',
    'user_terminal_list', 'user_terminal_read',
    'enter_worktree', 'exit_worktree',
    // Work that can be delegated or looped is outside the read-only preset's declared tools.
    'subagent', 'subagent_fork', 'workflow', 'ralph',
    'send_message', 'list_agents', 'wait_agent', 'list_subagent_models',
    // Host additions not declared by discuss: goal/todo state, job control, timeline writes, cross-session history.
    'create_goal', 'get_goal', 'update_goal', 'todo_write',
    'job_kill', 'job_list', 'job_output',
    'timeline_pull', 'timeline_read', 'timeline_reply', 'timeline_tasks', 'timeline_tree',
    'session_search', 'session_trace', 'session_event_search', 'session_event_read', 'session_event_trace',
    // No MCP server is useful to a read-only discussion after Godot/Blender are hidden.
    'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource',
    // 1.15.0: never expose the privileged native Unreal MCP (esp. call_tool) to read-only discuss.
    ...UNREAL_NATIVE_TOOLS,
  ]),
  // 1.10.0: leaf workers for the game lead. They must never delegate further or
  // touch the lead's coordination/goal/timeline/session/worktree state, and the
  // desktop-control / terminal / generic MCP-resource tools are not part of
  // either job. Their own MCP server tools (Godot or Blender) are gated in
  // mcp-gate by role, not denied here.
  'game-programmer': Object.freeze([
    // Leaf worker: no delegation or team coordination.
    'subagent', 'subagent_fork', 'workflow', 'ralph',
    'send_message', 'list_agents', 'wait_agent', 'list_subagent_models',
    // Goal/todo/timeline/cross-session history/worktree state belongs to the lead.
    'create_goal', 'get_goal', 'update_goal', 'todo_write',
    'timeline_pull', 'timeline_read', 'timeline_reply', 'timeline_tasks', 'timeline_tree',
    'enter_worktree', 'exit_worktree',
    'session_search', 'session_trace', 'session_event_search', 'session_event_read', 'session_event_trace',
    // A worker reports back through its final answer: no direct user channel or deliverable publishing.
    'ask_user_question', 'present',
    // Only the role's own MCP server tools are allowed; no generic MCP resource browsing.
    'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource',
    // Host-level web tools are not part of either local worker job (roles do not mount tool-web).
    'web_search', 'web_fetch',
    // No CUA, terminal, alternate shell or background job control.
    'cua_run_code',
    'terminal_open', 'terminal_send', 'terminal_read', 'terminal_signal', 'terminal_close', 'terminal_list',
    'user_terminal_list', 'user_terminal_read',
    'fl_bash',
    'job_kill', 'job_list', 'job_output',
    // 1.15.0: native Unreal MCP tools belong only to game-ue-programmer.
    ...UNREAL_NATIVE_TOOLS,
  ]),
  'game-artist': Object.freeze([
    // Blender-only role: no shell can run in this preset.
    'pwsh', 'bash',
    // Leaf worker: no delegation or team coordination.
    'subagent', 'subagent_fork', 'workflow', 'ralph',
    'send_message', 'list_agents', 'wait_agent', 'list_subagent_models',
    // Goal/todo/timeline/cross-session history/worktree state belongs to the lead.
    'create_goal', 'get_goal', 'update_goal', 'todo_write',
    'timeline_pull', 'timeline_read', 'timeline_reply', 'timeline_tasks', 'timeline_tree',
    'enter_worktree', 'exit_worktree',
    'session_search', 'session_trace', 'session_event_search', 'session_event_read', 'session_event_trace',
    // A worker reports back through its final answer: no direct user channel or deliverable publishing.
    'ask_user_question', 'present',
    // Only the role's own MCP server tools are allowed; no generic MCP resource browsing.
    'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource',
    // Host-level web tools are not part of either local worker job (roles do not mount tool-web).
    'web_search', 'web_fetch',
    // No CUA, terminal, alternate shell or background job control.
    'cua_run_code',
    'terminal_open', 'terminal_send', 'terminal_read', 'terminal_signal', 'terminal_close', 'terminal_list',
    'user_terminal_list', 'user_terminal_read',
    'fl_bash',
    'job_kill', 'job_list', 'job_output',
    // 1.15.0: native Unreal MCP tools belong only to game-ue-programmer.
    ...UNREAL_NATIVE_TOOLS,
  ]),
  // 1.12.0: optional hybrid leaf worker for SMALL tight Blender↔Godot technical-art
  // loops. It keeps core file work (incl. host-level apply_patch), pwsh/bash, skill
  // and BOTH Godot/Blender MCP servers, but no delegation/coordination, goals,
  // timeline, session history, CUA, terminal, jobs, web or admin/schedule tools.
  'game-tech-artist': Object.freeze([
    // Leaf worker: no delegation or team coordination.
    'subagent', 'subagent_fork', 'workflow', 'ralph',
    'send_message', 'list_agents', 'wait_agent', 'list_subagent_models',
    // Goal/todo/timeline/cross-session history/worktree state belongs to the lead.
    'create_goal', 'get_goal', 'update_goal', 'todo_write',
    'timeline_pull', 'timeline_read', 'timeline_reply', 'timeline_tasks', 'timeline_tree',
    'enter_worktree', 'exit_worktree',
    'session_search', 'session_trace', 'session_event_search', 'session_event_read', 'session_event_trace',
    // A worker reports back through its final answer: no direct user channel or deliverable publishing.
    'ask_user_question', 'present',
    // Both engine MCP servers are allowed for this role, but generic MCP resources are not.
    'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource',
    // Host-level web/admin tools are not part of a local technical-art closed loop.
    'web_search', 'web_fetch',
    'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view',
    'plugin_manager', 'plugin_market', 'plugin_install', 'plugin_list', 'plugin_search', 'plugin_remove', 'plugin_info',
    // No CUA, terminal, alternate shell or background job control.
    'cua', 'cua_run_code',
    'terminal_open', 'terminal_send', 'terminal_read', 'terminal_signal', 'terminal_close', 'terminal_list',
    'user_terminal_list', 'user_terminal_read',
    'fl_bash',
    'job_kill', 'job_list', 'job_output',
    // 1.15.0: native Unreal MCP tools belong only to game-ue-programmer.
    ...UNREAL_NATIVE_TOOLS,
  ]),
  // 1.15.0: Unity still has no engine MCP; Unreal native MCP is exposed only to game-ue-programmer.
  'game-unity-programmer': Object.freeze([...UNITY_UE_PROGRAMMER_DENY, ...UNREAL_NATIVE_TOOLS]),
  'game-ue-programmer': UNITY_UE_PROGRAMMER_DENY,
  // 1.18.0 new leaf roles: explicit deny stacks plus strict PRESET_ALLOW below.
  'game-qa': GAME_QA_DENY,
  'game-ue-tech-artist': UE_TECH_ARTIST_DENY,
});

/** Deny list for a preset id; built-in and unknown presets are untouched. */
export function denyFor(preset) {
  if (typeof preset !== 'string') return [];
  return PRESET_DENY[preset] ?? [];
}

/**
 * Final visible-tool allowlist for strictly minimal presets. When present, the
 * filtering host hides every tool name outside this set, including tools added
 * later by the host or other plugins. Other presets keep their deny-only view.
 */
export const PRESET_ALLOW = Object.freeze({
  game: Object.freeze(['subagent', 'ask_user_question']),
  // Unity: only core file/shell/skill tools (Unity editor/MCP not installed yet).
  // UE: core file/shell/skill + the 4 verified native Unreal MCP meta-tools only.
  // When Unity MCP is installed later, add its exact verified tools/list names here too.
  'game-unity-programmer': Object.freeze(['read', 'read_image', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'pwsh', 'bash', 'skill']),
  'game-ue-programmer': Object.freeze([
    'read', 'read_image', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'pwsh', 'bash', 'skill',
    'mcp__unreal__list_toolsets', 'mcp__unreal__describe_toolsets', 'mcp__unreal__describe_tools', 'mcp__unreal__call_tool',
  ]),
  // 1.18.1: QA gets ONLY 5 read/execute core tools (no skill) + 8 Godot test tools (13 total).
  'game-qa': Object.freeze([
    'read', 'read_image', 'glob', 'grep', 'pwsh',
    ...GAME_QA_GODOT_TOOLS,
  ]),
  // 1.18.0: Blender <-> Unreal tech artist gets core 9 (no bash) + 9 Blender + 4 Unreal = 22.
  'game-ue-tech-artist': Object.freeze([
    'apply_patch', 'edit', 'write', 'read', 'read_image', 'glob', 'grep', 'pwsh', 'skill',
    ...BLENDER_MCP_TOOLS,
    ...UNREAL_NATIVE_TOOLS,
  ]),
});

/** Allowlist for a preset id; empty for presets that are not allowlisted. */
export function allowFor(preset) {
  if (typeof preset !== 'string') return [];
  return PRESET_ALLOW[preset] ?? [];
}

/**
 * Per-preset MCP guidance policy for presets whose inherited prompt needs
 * trimming. `godot`/`blender`/`unreal` say whether that server's guidance stays; the
 * generic MCP resource guidance is always withdrawn for listed presets because
 * their MCP resource tools are denied. Built-in and unknown presets are not
 * listed, so their inherited prompt stays untouched.
 */
const MCP_GUIDANCE_POLICY = Object.freeze({
  swe: Object.freeze({ godot: false, blender: false, unreal: false }),
  discuss: Object.freeze({ godot: false, blender: false, unreal: false }),
  game: Object.freeze({ godot: false, blender: false, unreal: false }),
  'game-programmer': Object.freeze({ godot: true, blender: false, unreal: false }),
  'game-artist': Object.freeze({ godot: false, blender: true, unreal: false }),
  'game-tech-artist': Object.freeze({ godot: true, blender: true, unreal: false }),
  'game-unity-programmer': Object.freeze({ godot: false, blender: false, unreal: false }),
  'game-ue-programmer': Object.freeze({ godot: false, blender: false, unreal: true }),
  // 1.18.0: QA withdraws ALL MCP guidance (test method lives in its persona);
  // Blender <-> Unreal technical artist keeps only Blender + Unreal guidance.
  'game-qa': Object.freeze({ godot: false, blender: false, unreal: false }),
  'game-ue-tech-artist': Object.freeze({ godot: false, blender: true, unreal: true }),
});
const MCP_GUIDANCE_SERVER = /^mcp:(godot|blender|unreal)(?::|$)/u;

/**
 * Whether an assembled prompt section is MCP guidance withdrawn for a preset.
 * Built-in and unknown presets keep their inherited prompt untouched.
 */
export function shouldWithdrawMcpGuidance(preset, sectionName) {
  if (typeof preset !== 'string' || typeof sectionName !== 'string') return false;
  if (!Object.prototype.hasOwnProperty.call(MCP_GUIDANCE_POLICY, preset)) return false;
  const policy = MCP_GUIDANCE_POLICY[preset];
  if (sectionName === 'mcp-resource-servers') return true;
  if (sectionName === 'blender-mcp-bridge') return !policy.blender;
  const server = MCP_GUIDANCE_SERVER.exec(sectionName);
  if (server) return !policy[server[1]];
  return false;
}

/**
 * Final tool-view filter for one agent scope. `tools.restrict()` only masks
 * inherited registrations; tools registered later in the agent's own layer
 * (for example CUA's `cua_run_code`) stay visible. A host view sits above the
 * selected root, so denied names disappear from both schema capture and
 * execution even when they are own contributions or arrive after creation.
 */
export function createFilteringToolHost(deny, allow) {
  const denied = new Set(deny);
  const allowed = Array.isArray(allow) && allow.length > 0 ? new Set(allow) : null;
  const visible = (name) => !denied.has(name) && (allowed === null || allowed.has(name));
  let source;
  return {
    register() {
      throw new Error('preset-tools filtering host does not accept registrations');
    },
    include(next) {
      const previous = source;
      source = next;
      return () => {
        if (source === next) source = previous;
      };
    },
    get(name, scope) {
      if (!visible(name) || !source) return undefined;
      return source.get(name, scope);
    },
    getAll(scope) {
      if (!source) return [];
      return source.getAll(scope).filter((tool) => visible(tool?.name));
    },
  };
}

/**
 * Withdraw Godot/Blender MCP guidance from one prompt presentation. Empty text
 * (rather than dropping the entry) is the documented system-prompt contract
 * for withdrawing instructions, including for sessions that already admitted
 * the section. Other sections and tool-owned fields stay untouched.
 */
export function withdrawMcpGuidance(presentation, preset) {
  if (!presentation || !Array.isArray(presentation.sections)) return presentation;
  let changed = false;
  const sections = presentation.sections.map((section) => {
    if (!shouldWithdrawMcpGuidance(preset, section?.name) || section.text === '') return section;
    changed = true;
    return { ...section, text: '' };
  });
  return changed ? { ...presentation, sections } : presentation;
}

/** CUA contributes generic instructions under this section namespace. */
const CUA_GUIDANCE_SECTION = /^computer-use:/u;
/** Tool names that only exist while CUA is enabled for the session. */
const CUA_TOOL_NAME = /^(?:cua|cua_[a-z0-9_]+|user_terminal_[a-z0-9_]+)$/iu;

/** Whether a prompt section is CUA guidance rather than another tool's text. */
export function isCuaGuidanceSection(sectionName) {
  return typeof sectionName === 'string' && CUA_GUIDANCE_SECTION.test(sectionName);
}

/**
 * Whether CUA tools are visible in this agent's effective tool view. Returns
 * null when the view cannot be inspected, so callers leave the prompt alone
 * instead of withdrawing guidance on unknown state.
 */
export function hasVisibleCuaTools(agent) {
  try {
    const tools = agent?.ctx?.tools;
    if (!tools || typeof tools.getAll !== 'function') return null;
    const list = tools.getAll(agent);
    if (!Array.isArray(list)) return null;
    return list.some((tool) => typeof tool?.name === 'string' && CUA_TOOL_NAME.test(tool.name));
  } catch {
    return null;
  }
}

/**
 * Withdraw CUA guidance when the final tool view has no CUA tool. Modes that
 * still expose CUA tools (swe, game and other CUA-capable sessions) keep the
 * inherited guidance untouched. Empty text is the documented withdrawal form.
 */
export function withdrawCuaGuidance(presentation, cuaToolsVisible) {
  if (cuaToolsVisible !== false || !presentation || !Array.isArray(presentation.sections)) return presentation;
  let changed = false;
  const sections = presentation.sections.map((section) => {
    if (!isCuaGuidanceSection(section?.name) || section.text === '') return section;
    changed = true;
    return { ...section, text: '' };
  });
  return changed ? { ...presentation, sections } : presentation;
}

/**
 * System-prompt sections that exist only for the optional swe tools removed
 * in 1.8.0. Kept tools' sections (pwsh, jobs, subagent, web, CUA, ...) stay.
 * `tool:fl_bash` is not active in the current host but is listed safely.
 */
export const SWE_TOOL_GUIDANCE_SECTIONS = new Set([
  'timeline:planning',
  'tool:workflow',
  'tool:ralph',
  'tool:goal',
  'tool:session-query',
  'tool:pty',
  'tool:pty-panel',
  'tool:fl_bash',
]);

/** Whether one section is guidance for a tool denied in swe (1.8.0). */
export function shouldWithdrawSweToolGuidance(preset, sectionName) {
  return preset === 'swe' && typeof sectionName === 'string' && SWE_TOOL_GUIDANCE_SECTIONS.has(sectionName);
}

/**
 * Withdraw guidance whose tools are denied in swe only. Game, discuss and
 * built-in presets keep their inherited prompt untouched.
 */
export function withdrawSweToolGuidance(presentation, preset) {
  if (preset !== 'swe' || !presentation || !Array.isArray(presentation.sections)) return presentation;
  let changed = false;
  const sections = presentation.sections.map((section) => {
    if (!shouldWithdrawSweToolGuidance(preset, section?.name) || section.text === '') return section;
    changed = true;
    return { ...section, text: '' };
  });
  return changed ? { ...presentation, sections } : presentation;
}

function logEvent(entry) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, JSON.stringify({ t: Date.now(), ...entry }) + '\n', 'utf8');
    const stat = fs.statSync(LOG_FILE);
    if (stat.size > 100 * 1024) {
      const lines = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').slice(-100);
      fs.writeFileSync(LOG_FILE, lines.join('\n') + '\n', 'utf8');
    }
  } catch {
    /* diagnostics must never affect agent creation */
  }
}

function presetOf(ctx, agent) {
  try {
    const recorded = ctx.get('agentPresets')?.presetForSession?.(agent.session);
    if (recorded) return recorded;
  } catch {
    /* fall back to the creation header */
  }
  return agent?.session?.header?.agentPreset ?? null;
}

export function apply(ctx) {
  /** agentId -> { scope, preset, dispose, disposeHost } */
  const applied = new Map();

  const sync = (agent, reason) => {
    const id = agent && (agent.id || agent);
    if (!id) return;
    const entry = applied.get(String(id));
    const scope = entry?.scope || agent?.ctx;
    if (!scope?.tools || typeof scope.tools.restrict !== 'function') return;
    const preset = presetOf(ctx, agent);
    const deny = denyFor(preset);
    const allow = allowFor(preset);
    if (entry && entry.preset === preset) return;
    if (entry) {
      if (entry.disposeHost) {
        try { entry.disposeHost(); } catch { /* already disposed with the agent scope */ }
      }
      if (entry.dispose) {
        try { entry.dispose(); } catch { /* already disposed with the agent scope */ }
      }
      applied.delete(String(id));
    }
    if (deny.length === 0 && allow.length === 0) {
      if (entry) logEvent({ kind: 'allow', preset, reason, sessionId: String(id) });
      return;
    }
    let disposeHost;
    if (typeof scope.tools.setHosts === 'function') {
      try {
        disposeHost = scope.tools.setHosts(createFilteringToolHost(deny, allow));
      } catch (err) {
        logEvent({ kind: 'tool-host-failed', preset, reason, sessionId: String(id), error: String((err && err.message) || err) });
      }
    }
    try {
      const dispose = scope.tools.restrict({ deny: [...deny] });
      applied.set(String(id), { scope, preset, dispose, disposeHost });
      logEvent({ kind: 'restrict', preset, reason, sessionId: String(id), count: deny.length, allow: allow.length ? [...allow] : undefined, host: typeof disposeHost === 'function' });
    } catch (err) {
      if (disposeHost) {
        try { disposeHost(); } catch { /* agent scope may already be disposing */ }
      }
      logEvent({ kind: 'restrict-failed', preset, reason, sessionId: String(id), error: String((err && err.message) || err) });
    }
  };

  ctx.effect(() => ctx.on('agent/created', function (payload) {
    const agent = (payload && payload.agent) || payload;
    if (!agent) return;
    const id = agent.id || agent;
    if (!id) return;
    const scope = this && this.tools ? this : agent.ctx;
    if (scope?.tools) sync({ ...agent, id: String(id), ctx: scope, session: agent.session }, 'session-created');
  }));

  ctx.effect(() => ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'running' && agent) sync(agent, 'turn-start');
  }));

  ctx.effect(() => ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const presented = await next();
    try {
      const session = context?.session ?? context?.agent?.session;
      const preset = presetOf(ctx, { session });
      let filtered = withdrawMcpGuidance(presented, preset);
      const hadSweToolGuidance = Array.isArray(filtered?.sections)
        && filtered.sections.some((section) => shouldWithdrawSweToolGuidance(preset, section?.name) && section.text !== '');
      filtered = withdrawSweToolGuidance(filtered, preset);
      if (hadSweToolGuidance) {
        logEvent({
          kind: 'swe-tool-guidance-withdrawn',
          preset,
          sessionId: session?.id ?? context?.agent?.sessionId ?? null,
          sections: [...SWE_TOOL_GUIDANCE_SECTIONS],
        });
      }
      const cuaVisible = hasVisibleCuaTools(context?.agent);
      if (cuaVisible === false) {
        const hadCuaGuidance = Array.isArray(filtered?.sections)
          && filtered.sections.some((section) => isCuaGuidanceSection(section?.name) && section.text !== '');
        filtered = withdrawCuaGuidance(filtered, cuaVisible);
        if (hadCuaGuidance) {
          logEvent({
            kind: 'cua-guidance-withdrawn',
            preset,
            sessionId: session?.id ?? context?.agent?.sessionId ?? null,
          });
        }
      }
      return filtered;
    } catch (err) {
      logEvent({ kind: 'prompt-filter-failed', error: String((err && err.message) || err) });
      return presented;
    }
  }));

  ctx.inject(['agents'], (c) => {
    try {
      for (const agent of c.agents.list() || []) {
        if (agent?.ctx?.tools) sync(agent, 'startup');
      }
    } catch {
      /* startup scan is best effort */
    }
  });

  ctx.effect(() => () => {
    for (const entry of applied.values()) {
      if (entry.disposeHost) {
        try { entry.disposeHost(); } catch { /* agent scope already disposed */ }
      }
      try { entry.dispose(); } catch { /* agent scope already disposed */ }
    }
    applied.clear();
  });
}
