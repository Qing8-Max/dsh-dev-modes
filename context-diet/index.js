import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Context diet (dsh-dev-modes): deterministic, model-free progress files and
 * compaction-point condensation of old completed tool results.
 *
 * Safety model:
 *  - Listeners never call a model. They only persist deterministic summaries.
 *  - At token pressure only, old completed `tool/result` surface nodes outside
 *    the recent tail are replaced by smaller `tool/result` nodes with the same
 *    callId. The assistant tool_call/result pair stays valid and the session
 *    log plus raw output files are never deleted.
 *  - The shipped compaction-basic backend remains mounted. Any error here is
 *    caught and `next()` runs, so built-in LLM compaction stays the fallback.
 *  - Secrets matching common credential shapes are redacted from summaries,
 *    PROGRESS.md and state.json. Raw tool output files are private working
 *    copies and are never included in summaries.
 */

export const name = 'context-diet';

const COMMAND_TOOLS = new Set(['pwsh', 'bash', 'fl_bash']);
const FILE_TOOLS = new Set(['write', 'edit', 'apply_patch']);
/** Tools whose small, privacy-safe arguments enrich the condensed body (never state/PROGRESS). */
const ARG_TOOLS = new Set(['read', 'grep', 'glob', 'job_output', 'terminal_read', 'web_fetch', 'web_search']);
const START_MARK = '<!-- context-diet:managed:start -->';
const END_MARK = '<!-- context-diet:managed:end -->';

function debugDiag(s, message) {
  if (process.env.TG_DIET_DEBUG !== '1') return;
  try {
    const dir = path.join(s.home, 'storages', 'dsh-context-diet');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'debug.log'), `${new Date().toISOString()} ${s.id} ${message}\n`, 'utf8');
  } catch { /* diagnostics are optional */ }
}

export function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((block) => block && block.type === 'text' && typeof block.text === 'string' ? block.text : '').filter(Boolean).join('\n');
}

function clipLine(value, max = 200) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/** Redact common credential shapes before any deterministic summary is stored. */
export function redactText(input) {
  let s = String(input ?? '');
  s = s.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED PRIVATE KEY]');
  s = s.replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{8,}/gi, 'Bearer [REDACTED]');
  s = s.replace(/\b(?!blob)[a-z]{0,5}_(?:live|test)_[A-Za-z0-9]{8,}\b/g, '[REDACTED]');
  s = s.replace(/\b(?:sk|pk|rk|ghp|gho|ghs|ghu|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, '[REDACTED]');
  s = s.replace(/\b(?:AKIA|ASIA)[A-Z0-9]{12,}\b/g, '[REDACTED]');
  s = s.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, '[REDACTED JWT]');
  s = s.replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|client[_-]?secret|password|passwd|pwd|secret|authorization)["']?\s*[:=]\s*)(["']?)([^\s"',;]{4,})\2/gi, '$1$2[REDACTED]$2');
  return s;
}

export function redactAndClip(input, max = 200) {
  return clipLine(redactText(input), max);
}

/**
 * Deterministic, bounded, redacted high-signal snippets from one tool result.
 * Lines with tokens that are rare after digit normalization (unique IDs,
 * out-of-pattern rows) rank highest, then headings/keywords, then early lines.
 * This is what lets typical follow-up questions avoid a raw lookup; raw stays
 * available for exact or adversarial retrieval.
 */
export function extractInsights(text, options = {}) {
  const maxLines = Math.max(1, Number(options.maxLines ?? 8));
  const maxChars = Math.max(80, Number(options.maxChars ?? 800));
  const rawLines = String(text ?? '').split(/\r?\n/);
  const lines = [];
  for (const raw of rawLines) {
    const line = raw.trim();
    if (!line || /^```/.test(line)) continue;
    if (/^<\/?(?:path|type|content|stderr|stdout|output|result)>$/iu.test(line)) continue;
    lines.push(line);
  }
  if (lines.length === 0) return [];
  const sample = lines.slice(0, 1500);
  const df = new Map();
  const sets = sample.map((line) => {
    const set = new Set(normalizeTokens(line));
    for (const token of set) df.set(token, (df.get(token) || 0) + 1);
    return set;
  });
  const rareMax = Math.max(1, Math.floor(sample.length * 0.03));
  const keyword = /\b(?:error|exception|fail(?:ed|ure)?|warning|warn|pass(?:ed)?|ok|total|summary|result|count|score|exit code|status|value|id|key|needle|todo|fixme|config|version|default|true|false|null)\b|错误|失败|警告|总计|汇总|结果|状态|默认/iu;
  const candidates = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 4) continue;
    const set = sets[i] || new Set(normalizeTokens(line));
    let rare = 0;
    for (const token of set) if (token.length >= 4 && df.get(token) <= rareMax) rare += 1;
    let score = rare * 3;
    if (i < 2) score += 1;
    if (/^#{1,6}\s+/.test(line)) score += 3;
    if (keyword.test(line)) score += 2;
    if (/[:=]/.test(line) && line.length <= 260) score += 1;
    if (line.length > 260) score -= 1;
    candidates.push({ line, idx: i, score });
  }
  const chosen = [];
  let used = 0;
  for (const item of candidates.sort((a, b) => b.score - a.score || a.idx - b.idx)) {
    if (chosen.length >= maxLines) break;
    if (item.score <= 0) break;
    const line = clipLine(redactText(item.line), 220);
    if (used + line.length + 1 > maxChars && chosen.length > 0) continue;
    chosen.push({ idx: item.idx, text: line });
    used += line.length + 1;
  }
  if (chosen.length === 0) {
    for (let i = 0; i < Math.min(2, lines.length); i++) {
      chosen.push({ idx: i, text: clipLine(redactText(lines[i]), 220) });
    }
  }
  chosen.sort((a, b) => a.idx - b.idx);
  return chosen.map((item) => item.text);
}

function normalizeTokens(line) {
  return String(line).toLowerCase().replace(/\d+/g, '#')
    .replace(/[^a-z0-9_#\u4e00-\u9fff]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
}

/** Deterministic line span of a rendered tool result (for read/grep style output). */
export function lineRangeOf(text) {
  const nums = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*(\d+):\s/.exec(line);
    if (m) nums.push(Number(m[1]));
    if (nums.length > 5000) break;
  }
  if (nums.length === 0) return `lines: ${String(text ?? '').split(/\r?\n/).length}`;
  return `lines: ${Math.min(...nums)}-${Math.max(...nums)} (${nums.length} shown)`;
}

/**
 * Build the model-visible condensed tool result for v2. The state/PROGRESS
 * `summary.key` stays generic for successful commands (no stdout persisted);
 * only this bounded, redacted body carries snippets/IDs/line ranges.
 */
export function buildCondensedBody(summary, text, config = {}) {
  const args = summary?.args || {};
  const outcome = `${summary.status}${summary.exitCode === null || summary.exitCode === undefined ? '' : ', exit ' + summary.exitCode}`;
  const meta = [];
  if (typeof args.file_path === 'string' && args.file_path) meta.push(`path: ${clipLine(args.file_path, 180)}`);
  if (typeof args.pattern === 'string' && args.pattern) meta.push(`pattern: ${redactAndClip(args.pattern, 120)}`);
  if (typeof args.path === 'string' && args.path) meta.push(`search path: ${clipLine(args.path, 180)}`);
  if (args.offset !== undefined || args.limit !== undefined) {
    meta.push(`request: offset=${args.offset ?? 1}${args.limit !== undefined ? `, limit=${args.limit}` : ''}`);
  }
  if (summary.command) meta.push(`command: ${summary.command}`);
  meta.push(`chars: ${summary.chars}; ${lineRangeOf(text)}`);
  const insights = extractInsights(text, {
    maxLines: config.insightMaxLines ?? 8,
    maxChars: config.insightMaxChars ?? 800,
  });
  const lines = [
    '[context-diet] Earlier tool result condensed deterministically at a compaction point.',
    'The original output remains in the session log and in the raw file below.',
    `tool: ${summary.tool}`,
    ...meta,
    `outcome: ${outcome}`,
    `raw: ${summary.rawPath}`,
    `key: ${summary.key || '(no concise conclusion recorded)'}`,
  ];
  if (insights.length) {
    lines.push('snippets (deterministic, redacted):');
    for (const snippet of insights) lines.push(`- ${snippet}`);
  }
  lines.push('If exact details are needed, search or read a bounded range of the raw file; do not reload it in full.');
  return lines.join('\n');
}

/** Deterministic command outcome from rendered pwsh/fl-bash text. */
export function parseCommandOutcome(text, isError = false) {
  const s = String(text ?? '');
  const exitMatches = [...s.matchAll(/\[exit code:\s*(-?\d+)\]/g)];
  const exitCode = exitMatches.length ? Number(exitMatches.at(-1)[1]) : null;
  if (/\[timed out after \d+ms\]/.test(s)) return { status: 'timeout', exitCode: null };
  if (/\[killed by signal:[^\]]+\]/.test(s)) return { status: 'killed', exitCode };
  if (/\[still running after \d+ms/.test(s)) return { status: 'running', exitCode: null };
  if (exitCode !== null && exitCode !== 0) return { status: 'error', exitCode };
  if (isError) return { status: 'error', exitCode };
  return { status: 'ok', exitCode: exitCode ?? 0 };
}

function keyLine(text, status) {
  const lines = String(text ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (lines.length === 0) return '';
  if (status !== 'ok') {
    const hit = lines.find((line) => /error|exception|fatal|failed|failure|denied|refused|invalid|cannot|can't|not found|exit code|timed out|killed/i.test(line));
    if (hit) return redactAndClip(hit, 220);
    return redactAndClip(lines.at(-1), 220);
  }
  // Never copy successful command stdout into summaries or state files.
  return 'completed successfully (details in raw output only)';
}

function safePart(value, fallback = 'item') {
  const s = String(value ?? '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  return s || fallback;
}

function displayPath(raw, cwd) {
  try {
    if (!raw) return '';
    const abs = path.resolve(cwd, String(raw));
    const rel = path.relative(cwd, abs);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.replace(/\\/g, '/') : String(raw).replace(/\\/g, '/');
  } catch {
    return String(raw || '').replace(/\\/g, '/');
  }
}

function parseArgs(raw) {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Paths changed by structured file tools; unknown shell edits are intentionally not guessed. */
export function changedPaths(tool, args, meta, event) {
  if (event?.data?.message?.isError === true) return [];
  if (tool === 'write' || tool === 'edit') {
    const p = meta?.path || args?.file_path;
    return typeof p === 'string' && p ? [{ path: p, operation: meta?.operation || tool }] : [];
  }
  if (tool === 'apply_patch') {
    const input = typeof args?.input === 'string' ? args.input : '';
    const out = [];
    const re = /^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$|^\*\*\* Move to:\s*(.+)$/gm;
    let m;
    while ((m = re.exec(input)) !== null) out.push({ path: (m[1] || m[2] || '').trim(), operation: 'patch' });
    return out;
  }
  return [];
}

function newSessionState(session, config, home) {
  const id = String(session.id || 'unknown');
  const cwd = session.header?.cwd || process.cwd();
  const stateDir = path.join(cwd, '.token-diet');
  return {
    id, cwd, config, home,
    rawDir: path.join(home, 'storages', 'dsh-context-diet', safePart(id, 'session'), 'raw'),
    stateDir,
    stateFile: path.join(stateDir, 'state.json'),
    progressFile: path.join(cwd, config.progressFileName || 'PROGRESS.md'),
    calls: new Map(),
    summaries: new Map(),
    state: {
      version: 1,
      sessionId: id,
      cwd,
      preset: config.preset || null,
      updatedAt: null,
      filesChanged: [],
      commands: [],
      errors: [],
      toolResults: [],
      replacements: [],
      nextSteps: [],
    },
  };
}

function persist(s, config, logger) {
  try {
    const now = new Date().toISOString();
    const st = s.state;
    st.updatedAt = now;
    fs.mkdirSync(s.stateDir, { recursive: true });
    fs.writeFileSync(s.stateFile, JSON.stringify(st, null, 2) + '\n', 'utf8');
    const lines = [];
    lines.push(START_MARK);
    lines.push('## Auto progress (deterministic; no LLM)');
    lines.push('');
    lines.push(`_Updated ${now} · session ${st.sessionId.slice(-8)}_`);
    lines.push('');
    lines.push('**Files changed**');
    const files = st.filesChanged.slice(-12);
    lines.push(files.length ? files.map((f) => `- \`${f.path}\` (${f.operation})`).join('\n') : '- (none recorded)');
    lines.push('');
    lines.push('**Commands executed**');
    const cmds = st.commands.slice(-10);
    lines.push(cmds.length ? cmds.map((c) => `- ${c.tool}: ${clipLine(c.command, 120) || '(command unavailable)'} → ${c.status}${c.exitCode === null || c.exitCode === undefined ? '' : ', exit ' + c.exitCode}`).join('\n') : '- (none recorded)');
    lines.push('');
    lines.push('**Key errors**');
    const errs = st.errors.slice(-5);
    lines.push(errs.length ? errs.map((e) => `- ${e.tool} (${e.code}): ${e.message}${e.rawPath ? ` — raw: \`${e.rawPath}\`` : ''}`).join('\n') : '- (none recorded)');
    lines.push('');
    lines.push('**Next steps**');
    lines.push(st.nextSteps.length ? st.nextSteps.map((x) => `- ${x}`).join('\n') : '- Continue the current task.');
    lines.push('');
    if (st.replacements.length) {
      lines.push(`**Context condensed at compaction points:** ${st.replacements.length} old tool result(s) replaced by summaries + raw file references; recent turns untouched.`);
      lines.push('');
    }
    lines.push(`Raw outputs (read bounded ranges only): \`${s.rawDir}\``);
    lines.push(END_MARK);
    const block = lines.join('\n');
    let existing = '';
    try { existing = fs.readFileSync(s.progressFile, 'utf8'); } catch { /* new file */ }
    let next;
    if (existing.includes(START_MARK) && existing.includes(END_MARK)) {
      const a = existing.indexOf(START_MARK);
      const b = existing.indexOf(END_MARK, a) + END_MARK.length;
      next = existing.slice(0, a) + block + existing.slice(b);
    } else {
      next = (existing.trimEnd() ? existing.trimEnd() + '\n\n' : '') + block + '\n';
    }
    fs.writeFileSync(s.progressFile, next, 'utf8');
    return true;
  } catch (error) {
    try { logger?.warn?.(`context-diet: progress persistence failed: ${error && error.message || error}`); } catch { /* ignore logger failure */ }
    return false;
  }
}

function ensureRaw(s, event, text, tool, config) {
  if (text.length < Math.min(config.rawThresholdChars, config.minReplaceChars)) return null;
  try {
    fs.mkdirSync(s.rawDir, { recursive: true });
    const file = path.join(s.rawDir, `${String(event.seq).padStart(6, '0')}-${safePart(tool, 'tool')}.txt`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, text, { encoding: 'utf8', mode: 0o600 });
    return file;
  } catch {
    return null;
  }
}

function summarizeToolResult(s, event, config) {
  const data = event.data || {};
  const msg = data.message || {};
  const callId = msg.toolCallId || msg.source?.callId || '';
  const call = s.calls.get(callId);
  const tool = call?.name || 'unknown';
  const args = call?.args || {};
  const text = textOf(msg.content);
  const isError = msg.isError === true;
  const rawPath = ensureRaw(s, event, text, tool, config);
  let status = isError ? 'error' : 'ok';
  let exitCode = null;
  if (COMMAND_TOOLS.has(tool)) {
    const outcome = parseCommandOutcome(text, isError);
    status = outcome.status;
    exitCode = outcome.exitCode;
  } else if (/\[timed out after \d+ms\]/.test(text)) status = 'timeout';
  const key = keyLine(text, status);
  return {
    seq: Number(event.seq),
    turn: data.turn,
    step: data.step,
    callId: String(callId),
    tool,
    status,
    isError,
    exitCode,
    chars: text.length,
    rawPath,
    key,
    args,
    command: COMMAND_TOOLS.has(tool) && typeof args.command === 'string' ? redactAndClip(args.command, 200) : null,
    meta: data.meta,
  };
}

function remember(s, summary, config, logger) {
  const st = s.state;
  s.summaries.set(summary.seq, summary);
  if (summary.command !== null) {
    st.commands.push({ seq: summary.seq, turn: summary.turn, step: summary.step, tool: summary.tool, command: summary.command, status: summary.status, exitCode: summary.exitCode, rawPath: summary.rawPath });
    st.commands = st.commands.slice(-60);
  }
  for (const changed of changedPaths(summary.tool, summary.args, summary.meta, { data: { message: { isError: summary.isError } } })) {
    const p = displayPath(changed.path, s.cwd);
    if (!p) continue;
    const existing = st.filesChanged.find((f) => f.path === p);
    if (existing) { existing.operation = changed.operation; existing.seq = summary.seq; existing.turns = summary.turn; }
    else st.filesChanged.push({ path: p, operation: changed.operation, seq: summary.seq, turns: summary.turn });
  }
  st.filesChanged = st.filesChanged.slice(-120);
  if (summary.status !== 'ok' && summary.status !== 'running') {
    const code = summary.exitCode !== null && summary.exitCode !== 0 ? `exit:${summary.exitCode}` : summary.status.toUpperCase();
    st.errors.push({ seq: summary.seq, turn: summary.turn, tool: summary.tool, code, message: summary.key || '(no error line)', rawPath: summary.rawPath });
    st.errors = st.errors.slice(-30);
  }
  st.toolResults.push({
    seq: summary.seq, turn: summary.turn, step: summary.step, tool: summary.tool,
    status: summary.status, exitCode: summary.exitCode, chars: summary.chars,
    rawPath: summary.rawPath, key: summary.key,
  });
  st.toolResults = st.toolResults.slice(-100);
  const last = st.toolResults.at(-1);
  if (last && last.status !== 'ok' && last.status !== 'running') {
    st.nextSteps = [`Resolve the most recent ${last.tool} failure (${last.status}); inspect its raw output only as needed.`];
  } else {
    st.nextSteps = ['Continue the current task from the latest verified result; inspect PROGRESS.md/state.json before re-reading raw output.'];
  }
  if (config.writeFiles !== false) persist(s, config, logger);
}

/**
 * At a compaction point only: replace old completed tool results outside the
 * protected recent tail with deterministic summaries that cite their raw file.
 * Returns the number of replacements; 0 means built-in compaction stays free to act.
 */
export async function condenseAtCompactionPoint(ctx, agent, config, logger, state) {
  const s = state || ctx.__dietState;
  debugDiag(s, 'pre-step invoked');
  if (!s || config.replace === false) return 0;
  const session = agent.session;
  const header = session.requestHeader();
  const route = session.requestContext();
  if (!header || !route) return 0;
  const meter = ctx.get('tokenMeter');
  if (!meter || typeof meter.measure !== 'function') return 0;
  const comp = ctx.get('compaction')?.config || {};
  const W = route.contextWindow;
  const O = header.config?.maxTokens ?? 0;
  if (!Number.isFinite(W) || W <= 0) return 0;
  const ratio = typeof comp.thresholdRatio === 'number' ? comp.thresholdRatio : 0.5;
  const headroom = typeof comp.headroomTokens === 'number' ? comp.headroomTokens : 4096;
  const retainRatio = typeof comp.retainRatio === 'number' ? comp.retainRatio : 0.15;
  const budget = W - O - headroom;
  if (budget <= 0) return 0;
  const threshold = Math.floor(Math.min(W * ratio, budget));
  let measurement = meter.measure(session, header);
  debugDiag(s, `W=${W} O=${O} ratio=${ratio} headroom=${headroom} threshold=${threshold} total=${measurement.totalTokens} compKeys=${Object.keys(comp).join(',')}`);
  if (!(measurement.totalTokens >= threshold)) return 0;
  // v2: after one rewrite, require meaningful context growth before touching
  // history again. This keeps the cache prefix stable and avoids per-step churn.
  const cooldown = Math.max(0, Number(config.rewriteCooldownTokens ?? 2048));
  if (s.lastCondenseInputTokens !== null && s.lastCondenseInputTokens !== undefined
      && measurement.totalTokens < s.lastCondenseInputTokens + cooldown) return 0;
  const retainTokens = typeof comp.retainTokens === 'number' ? comp.retainTokens : Math.floor((W - O) * retainRatio);
  const priced = measurement.nodes || [];
  const surfaceNodes = session.surface.nodes;
  if (priced.length !== surfaceNodes.length) throw new Error('context-diet: meter/surface mismatch');
  const events = await session.readEvents(0, session.seq);
  const firstIdx = events[surfaceNodes[0]]?.type === 'system/message' ? 1 : 0;
  let keepFromIdx = priced.length;
  let accumulated = 0;
  for (let i = priced.length - 1; i >= 0; i--) {
    accumulated += priced[i].tokens || 0;
    keepFromIdx = i;
    if (accumulated >= retainTokens) break;
  }
  if (keepFromIdx <= firstIdx) return 0;
  const boundarySeq = surfaceNodes[keepFromIdx];
  // v2: never condense the newest tool result(s), even when the token tail is small.
  const protectLatest = Math.max(0, Math.floor(Number(config.protectLatestResults ?? 1)));
  const resultSeqs = surfaceNodes.filter((seq) => events[seq]?.type === 'tool/result');
  const protectedLatest = new Set(protectLatest > 0 ? resultSeqs.slice(-protectLatest) : []);
  const currentTurn = events.reduce((max, event) => Math.max(max, Number(event?.data?.turn ?? 0)), 0);
  debugDiag(s, `nodes=${priced.length} firstIdx=${firstIdx} keepFromIdx=${keepFromIdx} boundarySeq=${boundarySeq} retain=${retainTokens} nodeTokens=${priced.map((n) => n.seq + ':' + n.tokens).join(' ')}`);
  const replacements = [];
  const changed = [];
  for (let i = firstIdx; i < priced.length && surfaceNodes[i] < boundarySeq; i++) {
    const seq = surfaceNodes[i];
    const event = events[seq];
    debugDiag(s, `candidate seq=${seq} type=${event?.type} surfaceOp=${JSON.stringify(event?.surfaceOp)} chars=${event?.data?.message ? textOf(event.data.message.content).length : -1}`);
    if (!event || event.type !== 'tool/result') continue;
    if (event.surfaceOp && event.surfaceOp !== 'append') continue;
    if (protectedLatest.has(seq)) continue;
    const original = event.data?.message;
    if (!original || original.role !== 'tool') continue;
    const text = textOf(original.content);
    if (text.length < config.minReplaceChars) continue;
    let summary = s.summaries.get(seq);
    if (!summary) {
      summary = summarizeToolResult(s, event, config);
      s.summaries.set(seq, summary);
    }
    // v2: recent tail + protectLatestResults guard hot results. Strict old-turn-only
    // is opt-in because long single-turn tool batches also need safe condensation
    // before the built-in pruner would otherwise destroy every result (including the newest).
    if (config.oldTurnOnly === true && summary.turn != null && currentTurn > 0 && !(Number(summary.turn) < currentTurn)) continue;
    if (!summary.rawPath || !fs.existsSync(summary.rawPath)) summary.rawPath = ensureRaw(s, event, text, summary.tool, config);
    if (!summary.rawPath) continue;
    const body = buildCondensedBody(summary, text, config);
    const minSaving = Math.max(16, Number(config.minSavingChars ?? 512));
    if (body.length > text.length - minSaving) continue;
    // The session store permits a tool/result rewrite to change ONLY content:
    // keep identity, callId, error flags and all other event fields identical.
    const replacement = { ...original, content: [{ type: 'text', text: body }] };
    const replacementData = { ...event.data, message: replacement };
    replacements.push(['tool/result', replacementData, { surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq] }]);
    changed.push({ seq, tool: summary.tool, beforeChars: text.length, afterChars: body.length, rawPath: summary.rawPath });
  }
  if (replacements.length === 0) return 0;
  debugDiag(s, `appending ${replacements.length} replacements`);
  session.append(replacements);
  // Cooldown baseline is the post-rewrite prompt estimate (chars/4 is a conservative
  // cheap proxy); using the pre-rewrite measurement would block the next legitimate
  // condensation after a large drop even when context grows back by >cooldown.
  const savedChars = changed.reduce((sum, item) => sum + Math.max(0, item.beforeChars - item.afterChars), 0);
  s.lastCondenseInputTokens = Math.max(0, measurement.totalTokens - Math.ceil(savedChars / 4));
  s.lastCondenseAtSeq = Number(session.seq);
  const now = new Date().toISOString();
  for (const c of changed) {
    s.state.replacements.push({ ...c, at: now });
    const rec = s.state.toolResults.find((r) => r.seq === c.seq);
    if (rec) { rec.condensedAt = now; rec.replacementChars = c.afterChars; }
  }
  s.state.nextSteps = ['The older tool results were condensed; continue from the retained recent turns. Read a cited raw file by bounded range only when exact details are needed.'];
  if (config.writeFiles !== false) persist(s, config, logger);
  return replacements.length;
}

export function apply(ctx, rawConfig = {}) {
  const config = {
    // Opt-in only: presets decide whether deterministic context-diet is enabled.
    enabled: false,
    replace: true,
    writeFiles: true,
    rawThresholdChars: 1024,
    minReplaceChars: 1024,
    // v2 deterministic summary/policy controls (all opt-in with the preset switch).
    insightMaxLines: 8,
    insightMaxChars: 800,
    minSavingChars: 512,
    protectLatestResults: 1,
    rewriteCooldownTokens: 2048,
    progressFileName: 'PROGRESS.md',
    ...rawConfig,
  };
  if (config.enabled === false) return;
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const logger = ctx.logger;
  const states = new Map();
  const getState = (session) => {
    const id = String(session.id || 'session');
    if (!states.has(id)) states.set(id, newSessionState(session, config, home));
    return states.get(id);
  };

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    try {
      if (!event || typeof event.type !== 'string') return;
      if (event.surfaceOp && event.surfaceOp !== 'append') return; // never re-summarize our own replacements
      const s = getState(session);
      if (event.type === 'tool/call' && event.data) {
        const name = event.data.name || 'unknown';
        let args = {};
        if (COMMAND_TOOLS.has(name) || FILE_TOOLS.has(name) || ARG_TOOLS.has(name)) args = parseArgs(event.data.arguments);
        s.calls.set(String(event.data.callId), { name, args });
        if (s.calls.size > 500) s.calls.delete(s.calls.keys().next().value);
        return;
      }
      if (event.type === 'tool/result' && event.data) {
        const summary = summarizeToolResult(s, event, config);
        if (event.data.message?.toolCallId) s.calls.delete(String(event.data.message.toolCallId));
        remember(s, summary, config, logger);
        return;
      }
      if (event.type === 'turn/end' && event.data) {
        const reason = event.data.reason?.kind || 'unknown';
        const st = s.state;
        if (reason === 'completed') {
          const last = st.toolResults.at(-1);
          if (!last || last.status === 'ok' || last.status === 'running') {
            st.nextSteps = ['Continue the current task from the latest verified result; inspect PROGRESS.md/state.json before re-reading raw output.'];
          }
        } else {
          st.nextSteps = [`Previous turn ended with ${reason}; inspect state.json errors before retrying.`];
          st.errors.push({ seq: Number(event.seq), turn: event.data.turn, tool: 'turn', code: String(reason).toUpperCase(), message: 'Turn ended with ' + reason, rawPath: null });
          st.errors = st.errors.slice(-30);
        }
        if (config.writeFiles !== false) persist(s, config, logger);
      }
    } catch (error) {
      try { logger?.warn?.(`context-diet: deterministic summary skipped: ${error && error.message || error}`); } catch { /* ignore */ }
    }
  }));

  // Run before the built-in backend's pressure listener so deterministic
  // condensation gets the first chance; next() always reaches the fallback.
  ctx.effect(() => ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    if (config.enabled !== false && config.replace !== false && !signal?.aborted) {
      try {
        const state = agent?.session ? getState(agent.session) : undefined;
        const count = state ? await condenseAtCompactionPoint(ctx, agent, config, logger, state) : 0;
        if (count > 0) logger?.info?.(`context-diet: condensed ${count} old tool result(s) at compaction point`);
      } catch (error) {
        // Fallback: swallow only our own deterministic step; built-in compaction runs next.
        try { if (agent?.session) debugDiag(getState(agent.session), `pre-step error ${error && error.stack || error}`); } catch { /* ignore */ }
        try { logger?.warn?.(`context-diet: compaction-point condensation failed, built-in compaction remains available: ${error && error.message || error}`); } catch { /* ignore */ }
      }
    }
    return next();
  }, { prepend: true }));
}
