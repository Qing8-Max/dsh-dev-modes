window.__ModuleLoader__.load({
  id: 'dsh-dev-modes',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const baseBtn = {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      height: 28,
      padding: '0 8px',
      border: '1px solid rgba(128,128,128,0.35)',
      borderRadius: 8,
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      fontSize: 13,
      lineHeight: 1,
      cursor: 'pointer',
    };

    async function getJson(url) {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    }

    async function postJson(url, body) {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        let detail = '';
        try {
          const j = await res.json();
          detail = (j && j.error) || '';
        } catch (e) {}
        throw new Error('HTTP ' + res.status + ' ' + detail);
      }
      return await res.json();
    }

    function stateUrl(apiPath, sessionId) {
      return apiPath + '/state' + (sessionId ? '?sessionId=' + encodeURIComponent(sessionId) : '');
    }

    /**
     * 一个开关按钮。
     * sessionId 来自插槽标准 props —— 必须带上，否则宿主只能猜"当前会话"，
     * 多开窗口时会写到别的会话去（表现就是"点了没反应 / 关不掉"）。
     */
    function SwitchButton({ apiPath, sessionId, swKey, iconOn, iconOff, labelOn, labelOff, titleOn, titleOff }) {
      const [value, setValue] = React.useState(true);
      const [ready, setReady] = React.useState(false);
      const [busy, setBusy] = React.useState(false);
      const [note, setNote] = React.useState('');

      const refresh = React.useCallback(async () => {
        try {
          const s = await getJson(stateUrl(apiPath, sessionId));
          setReady(Boolean(s.ready));
          setValue(s[swKey] !== false);
        } catch (e) {
          setReady(false);
        }
      }, [apiPath, sessionId, swKey]);

      React.useEffect(() => {
        refresh();
        const id = setInterval(refresh, 5000);
        return () => clearInterval(id);
      }, [refresh]);

      const onClick = async () => {
        if (busy || !ready) return;
        setBusy(true);
        setNote('');
        const next = !value;
        try {
          await postJson(apiPath + '/set', { sessionId, [swKey]: next });
          setValue(next);
          setNote(next ? '已开启' : '已关闭');
          setTimeout(() => setNote(''), 3000);
          setTimeout(refresh, 300);
        } catch (e) {
          setNote('切换失败：' + ((e && e.message) || String(e)));
          setTimeout(() => setNote(''), 6000);
        } finally {
          setBusy(false);
        }
      };

      const icon = !ready ? '⏳' : value ? iconOn : iconOff;
      const label = !ready ? '未就绪' : value ? labelOn : labelOff;
      const title = !ready
        ? sessionId
          ? '本会话尚未建立，稍后再试'
          : '还没有会话，稍后再试'
        : value
          ? titleOn
          : titleOff;

      return h(
        'div',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6 } },
        h(
          'button',
          {
            type: 'button',
            onClick,
            disabled: busy || !ready,
            title,
            style: Object.assign({}, baseBtn, busy || !ready ? { opacity: 0.55 } : null),
          },
          h('span', { style: { fontSize: 14 } }, icon),
          h('span', { style: { fontSize: 12, opacity: 0.85 } }, label),
        ),
        note ? h('span', { style: { fontSize: 12, opacity: 0.75, whiteSpace: 'nowrap' } }, note) : null,
      );
    }

    function DevModeSwitch(props) {
      const sessionId = props && props.sessionId;
      return h(
        'div',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
        h(SwitchButton, {
          apiPath: '/dsh-session-lock',
          sessionId,
          swKey: 'locked',
          iconOn: '🔒',
          iconOff: '🔓',
          labelOn: '禁止读其它会话',
          labelOff: '允许读其它会话',
          titleOn: '当前会话已锁定：不会读取其它会话的内容。点击允许。',
          titleOff: '当前会话已允许：可以读取其它会话。点击锁定。',
        }),
      );
    }

    /* ---------------------------------------------------------------------
     * 1.16.0 Engine environment doctor
     *
     * A separate, session-scoped `conversation.input.dock` occupant. It does
     * not replace or wrap the composer-dock controls above. It only appears in
     * game presets (`agentPreset` projection): a tiny neutral text entry when
     * idle, a quiet one-line warning above the composer when a relevant tool
     * is missing, and four status cards only after the user expands it.
     * Nothing here installs, downloads, edits configs, or blocks sending.
     * ------------------------------------------------------------------- */
    const ENV_API = '/dsh-dev-modes/env-status';
    const ENV_SLOT_ID = 'dsh-dev-modes-env-doctor';
    const ENV_DISMISS_PREFIX = 'dsh-dev-modes.env-dismissed:';
    const ENV_GAME_PRESET = /^game(?:-|$)/;
    const ENV_ROLE_RELEVANCE = {
      'game-programmer': ['godot'],
      'game-artist': ['blender'],
      'game-tech-artist': ['godot', 'blender'],
      'game-ue-programmer': ['unreal'],
      'game-unity-programmer': ['unity'],
    };
    const envMemoryDismissed = new Set();

    const ENV_TEXT = {
      zh: {
        entry: '引擎环境',
        entryTitle: '查看引擎环境检测（Godot / Blender / Unreal / Unity）',
        checkingTitle: '正在检测引擎环境…',
        warnPrefix: '引擎工具未就绪：',
        errorPrefix: '环境检测失败：',
        view: '查看',
        retry: '重试',
        proceed: '仅用文件/CLI 继续',
        proceedTitle: '本次会话不再提示；仍可随时从“引擎环境”重新打开',
        title: '引擎环境',
        subtitle: '只做检测和手动指引，不会自动安装、下载或修改引擎、项目、配置。',
        recheck: '重新检测',
        checking: '检测中…',
        refreshing: '正在重新检测…',
        collapse: '收起',
        stale: '上次检测失败，以下为上一次结果：',
        panelError: '暂时无法读取环境状态。可继续仅用文件/CLI；确认插件已启用后再重试。',
        noData: '还没有检测结果。',
        proceedLong: '仅用文件/CLI 继续（本次会话不再提示）',
        dismissed: '本次会话已隐藏提示，可继续仅用文件/CLI。',
        autoInstall: '自动安装：暂不支持（仅手动指引）',
        securityNote: '仅显示工具就绪状态，不代表安全或权限保证；仍以 DSH 与你的授权为准。',
        status_available: '已就绪',
        status_disconnected: '未就绪',
        status_not_installed: '未安装',
        status_unknown: '状态未知',
        dep_godot: 'Godot MCP',
        dep_blender: 'Blender MCP',
        dep_unreal: 'Unreal MCP',
        dep_unity: 'Unity',
        fact_engineFound: '已找到引擎',
        fact_engineMissing: '未找到引擎',
        fact_toolsOn: 'MCP 工具已注册',
        fact_toolsOff: '未发现 MCP 工具',
        fact_toolsUnknown: '暂无法读取工具列表',
        fact_bridgeInstalled: '桥接插件已安装',
        fact_bridgeMissing: '桥接插件未安装',
        fact_bridgeReachable: '桥接端口可连接',
        fact_bridgeUnreachable: '桥接端口不可达',
        fact_bridgeUnknown: '桥接端口状态未知',
        fact_endpointOn: 'MCP 端点已响应',
        fact_endpointOff: 'MCP 端点未响应',
        fact_experimental: 'UE 5.9 原生 MCP · Experimental',
        fact_unityOffline: 'MCP 未接入 · 暂不支持自动安装',
        issue_godot_not_installed: 'Godot 未安装',
        issue_godot_mcp_missing: 'Godot MCP 未安装/未启用',
        issue_godot_disconnected: 'Godot MCP 未连接',
        issue_godot_connecting: 'Godot MCP 正在连接',
        issue_godot_unknown: 'Godot 状态未知',
        issue_blender_not_installed: 'Blender 未安装',
        issue_blender_bridge_missing: 'Blender MCP 桥接未安装',
        issue_blender_disconnected: 'Blender MCP 未连接',
        issue_blender_not_registered: 'Blender MCP 桥接未注册',
        issue_blender_unknown: 'Blender 状态未知',
        issue_unreal_timeout: 'Unreal MCP 探测超时',
        issue_unreal_disconnected: 'Unreal MCP 未连接',
        issue_unreal_unknown: 'Unreal MCP 状态未知',
        issue_unity_not_installed: 'Unity 未安装（暂无自动安装）',
        issue_unity_mcp_missing: 'Unity MCP 未接入',
        issue_unity_disconnected: 'Unity MCP 未就绪',
        issue_unity_unknown: 'Unity 状态未知',
        issue_generic: '工具未就绪',
        manual_godot_missing: '手动指引：安装 Godot 4.5+，并在 DSH 插件中启用已安装的 Godot MCP（@local/godot-mcp）；确认 GODOT_PATH 指向 Godot 可执行文件，然后重新检测。',
        manual_godot_unknown: '手动确认 Godot MCP 已启用且 Godot 可执行文件可用，再重新检测。',
        manual_blender_editor: '手动指引：打开 Blender（≥5.1），在 MCP Add-on 面板点 Start/开启监听（默认 127.0.0.1:9876），然后重新检测。',
        manual_blender_bridge: '手动指引：在 DSH 插件中安装并启用 dsh-blender-mcp-bridge，确认 Blender 已安装 MCP Add-on；启动监听后重新检测。',
        manual_blender_install: '手动指引：安装 Blender（≥5.1）及 MCP Add-on，再在 DSH 插件中启用 dsh-blender-mcp-bridge；本插件不执行安装。',
        manual_blender_unknown: '手动确认 Blender 已打开且 MCP Add-on 正在监听，再重新检测。',
        manual_unreal_missing: '手动指引：打开 UE 5.9 工程；在 Edit > Plugins 确认 Unreal MCP 与 All Toolsets 已启用；在 Edit > Editor Preferences > Agentic Workflows > Model Context Protocol 确认 Auto Start Server 与默认 127.0.0.1:8000/mcp，然后重新检测。若 DSH 先启动，可能需要重启 DSH。',
        manual_unreal_unknown: '手动确认 127.0.0.1:8000/mcp 是 UE 5.9 的 Unreal MCP（Experimental）且端口/路径未被修改，再重新检测。',
        manual_unity_install: '暂不支持自动安装 Unity 或 Unity MCP。可先仅用文件/CLI 继续；如需编辑器工具，请自行安装 Unity 与兼容 MCP 并确认权限范围，再重新检测。',
        manual_unity_offline: '检测到 Unity，但未发现可用 MCP；暂不支持自动接入。可先仅用文件/CLI 继续，或手动启用兼容 MCP 后重新检测。',
        manual_ready: '已就绪，无需操作；若之后不可用，请重新检测或重启 DSH。',
      },
      en: {
        entry: 'Engine setup',
        entryTitle: 'View engine environment status (Godot / Blender / Unreal / Unity)',
        checkingTitle: 'Checking engine environment…',
        warnPrefix: 'Engine tools not ready: ',
        errorPrefix: 'Environment check failed: ',
        view: 'View',
        retry: 'Retry',
        proceed: 'Continue with files/CLI only',
        proceedTitle: 'Hide for this session; reopen anytime from Engine setup',
        title: 'Engine environment',
        subtitle: 'Detection and manual guidance only. Nothing is installed, downloaded, or changed.',
        recheck: 'Check again',
        checking: 'Checking…',
        refreshing: 'Checking again…',
        collapse: 'Collapse',
        stale: 'The last check failed; showing the previous result: ',
        panelError: 'Environment status is unavailable. You can continue with files/CLI only; confirm the plugin is enabled and retry.',
        noData: 'No status result yet.',
        proceedLong: 'Continue with files/CLI only (hide for this session)',
        dismissed: 'Notices are hidden for this session; files/CLI-only work is still available.',
        autoInstall: 'Auto-install: not available (manual guidance only)',
        securityNote: 'Readiness only, not a security or permission guarantee; DSH and your approvals still govern tool access.',
        status_available: 'Ready',
        status_disconnected: 'Not ready',
        status_not_installed: 'Not installed',
        status_unknown: 'Unknown',
        dep_godot: 'Godot MCP',
        dep_blender: 'Blender MCP',
        dep_unreal: 'Unreal MCP',
        dep_unity: 'Unity',
        fact_engineFound: 'Engine found',
        fact_engineMissing: 'Engine not found',
        fact_toolsOn: 'MCP tools registered',
        fact_toolsOff: 'No MCP tools found',
        fact_toolsUnknown: 'Tool list unavailable',
        fact_bridgeInstalled: 'Bridge plugin installed',
        fact_bridgeMissing: 'Bridge plugin not installed',
        fact_bridgeReachable: 'Bridge port reachable',
        fact_bridgeUnreachable: 'Bridge port unreachable',
        fact_bridgeUnknown: 'Bridge port status unknown',
        fact_endpointOn: 'MCP endpoint responded',
        fact_endpointOff: 'MCP endpoint did not respond',
        fact_experimental: 'UE 5.9 native MCP · Experimental',
        fact_unityOffline: 'No MCP connected · auto-install unsupported',
        issue_godot_not_installed: 'Godot is not installed',
        issue_godot_mcp_missing: 'Godot MCP is not installed or enabled',
        issue_godot_disconnected: 'Godot MCP is not connected',
        issue_godot_connecting: 'Godot MCP is connecting',
        issue_godot_unknown: 'Godot status is unknown',
        issue_blender_not_installed: 'Blender is not installed',
        issue_blender_bridge_missing: 'Blender MCP bridge is not installed',
        issue_blender_disconnected: 'Blender MCP is not connected',
        issue_blender_not_registered: 'Blender MCP bridge is not registered',
        issue_blender_unknown: 'Blender status is unknown',
        issue_unreal_timeout: 'Unreal MCP probe timed out',
        issue_unreal_disconnected: 'Unreal MCP is not connected',
        issue_unreal_unknown: 'Unreal MCP status is unknown',
        issue_unity_not_installed: 'Unity is not installed (no auto-install)',
        issue_unity_mcp_missing: 'Unity MCP is not connected',
        issue_unity_disconnected: 'Unity MCP is not ready',
        issue_unity_unknown: 'Unity status is unknown',
        issue_generic: 'Tool is not ready',
        manual_godot_missing: 'Manual steps: install Godot 4.5+, enable the already-installed Godot MCP (@local/godot-mcp) in DSH plugins, confirm GODOT_PATH points to the Godot executable, then check again.',
        manual_godot_unknown: 'Verify the Godot MCP plugin is enabled and its executable is reachable, then check again.',
        manual_blender_editor: 'Manual steps: open Blender (>=5.1), click Start in the MCP add-on panel to listen (default 127.0.0.1:9876), then check again.',
        manual_blender_bridge: 'Manual steps: install and enable dsh-blender-mcp-bridge in DSH plugins, confirm the Blender MCP add-on is installed, start its listener, then check again.',
        manual_blender_install: 'Manual steps: install Blender (>=5.1) and its MCP add-on, then enable dsh-blender-mcp-bridge in DSH plugins. This plugin does not install or download anything.',
        manual_blender_unknown: 'Verify Blender is open and its MCP add-on is listening, then check again.',
        manual_unreal_missing: 'Manual steps: open the UE 5.9 project; confirm Unreal MCP and All Toolsets are enabled under Edit > Plugins; under Edit > Editor Preferences > Agentic Workflows > Model Context Protocol confirm Auto Start Server and the default 127.0.0.1:8000/mcp endpoint; then check again. If DSH started first, restarting DSH may be required.',
        manual_unreal_unknown: 'Confirm 127.0.0.1:8000/mcp is the UE 5.9 Unreal MCP endpoint (Experimental) with its default port/path, then check again.',
        manual_unity_install: 'Auto-installing Unity or wiring Unity MCP is not supported. Continue with files/CLI only, or install Unity and a compatible MCP yourself, verify its permission scope, then check again.',
        manual_unity_offline: 'Unity was detected, but no usable MCP was found; automatic wiring is not supported. Continue with files/CLI only, or enable a compatible MCP manually and check again.',
        manual_ready: 'Ready; nothing to do. If it stops working, check again or restart DSH.',
      },
    };

    function chooseEnvLang() {
      let locale = '';
      try {
        if (typeof navigator !== 'undefined' && navigator) {
          const list = navigator.languages;
          locale = String((Array.isArray(list) && list.length ? list[0] : navigator.language) || '');
        }
        if (!locale && typeof document !== 'undefined' && document && document.documentElement) {
          locale = String(document.documentElement.lang || '');
        }
      } catch (e) {
        locale = '';
      }
      if (/^zh(?:-|_|$)/i.test(locale)) return 'zh';
      if (/^en(?:-|_|$)/i.test(locale)) return 'en';
      return locale ? 'en' : 'zh';
    }

    function envText(lang) {
      return ENV_TEXT[lang === 'en' ? 'en' : 'zh'];
    }

    function envDismissKey(sessionId) {
      return ENV_DISMISS_PREFIX + encodeURIComponent(String(sessionId));
    }

    function envDismissedInThisSession(sessionId) {
      if (!sessionId) return false;
      if (envMemoryDismissed.has(sessionId)) return true;
      try {
        return window.sessionStorage.getItem(envDismissKey(sessionId)) === '1';
      } catch (e) {
        return false;
      }
    }

    function envRememberDismissed(sessionId) {
      if (!sessionId) return;
      envMemoryDismissed.add(sessionId);
      try {
        window.sessionStorage.setItem(envDismissKey(sessionId), '1');
      } catch (e) {
        // In-memory fallback keeps the control usable if storage is denied.
      }
    }

    function envErrorMessage(error) {
      if (error && (error.code === 'ENV_TIMEOUT' || error.name === 'AbortError')) return 'TIMEOUT';
      const message = error && error.message ? String(error.message) : String(error || 'UNKNOWN');
      return message.replace(/\s+/g, ' ').slice(0, 120);
    }

    async function fetchEnvStatus(fresh) {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      let timer = null;
      if (controller) {
        timer = setTimeout(() => {
          try { controller.abort(); } catch (e) { /* ignore */ }
        }, 5000);
      }
      try {
        const url = ENV_API + (fresh ? '?fresh=1' : '');
        const res = await fetch(url, {
          cache: 'no-store',
          method: 'GET',
          headers: { accept: 'application/json' },
          ...(controller ? { signal: controller.signal } : {}),
        });
        if (!res || !res.ok) {
          let code = '';
          try {
            const body = res && typeof res.json === 'function' ? await res.json() : null;
            if (body && typeof body.error === 'string') code = body.error.slice(0, 60);
          } catch (e) {
            code = '';
          }
          throw new Error('HTTP ' + (res ? res.status : 0) + (code ? ' ' + code : ''));
        }
        const json = await res.json();
        if (!json || json.ok !== true || json.schemaVersion !== 1 || !Array.isArray(json.dependencies)) {
          throw new Error('INVALID_STATUS');
        }
        return json;
      } catch (error) {
        if (error && (error.name === 'AbortError' || (controller && controller.signal && controller.signal.aborted))) {
          const timeout = new Error('TIMEOUT');
          timeout.code = 'ENV_TIMEOUT';
          throw timeout;
        }
        throw error;
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    }

    function envDependency(deps, id) {
      if (!Array.isArray(deps)) return null;
      for (const dep of deps) {
        if (dep && dep.id === id) return dep;
      }
      return null;
    }

    /**
     * Relevant warnings only. The game coordinator warns only for tools that
     * appear to be installed/configured yet are not ready (so a fresh profile
     * without engines is not nagged); a concrete engine role warns for its
     * own missing dependency. Unity is never warned about when not installed.
     */
    function selectEnvWarnings(preset, deps) {
      if (!Array.isArray(deps)) return [];
      const ids = typeof preset === 'string' && Object.prototype.hasOwnProperty.call(ENV_ROLE_RELEVANCE, preset)
        ? ENV_ROLE_RELEVANCE[preset]
        : null;
      if (ids) {
        const out = [];
        for (const id of ids) {
          const dep = envDependency(deps, id);
          if (!dep || dep.status === 'available') continue;
          if (id === 'unity' && dep.installed !== true) continue;
          out.push(dep);
        }
        return out;
      }
      return deps.filter((dep) => dep
        && dep.status !== 'available'
        && dep.installed === true
        && !(dep.id === 'unity' && dep.status === 'not-installed'));
    }

    function envIssueText(dep, t) {
      if (!dep) return t.issue_generic;
      const status = dep.status;
      const reason = dep.reason || '';
      if (dep.id === 'godot') {
        if (status === 'not-installed') return t.issue_godot_not_installed;
        if (reason === 'mcp-not-installed') return t.issue_godot_mcp_missing;
        if (reason === 'mcp-connecting') return t.issue_godot_connecting;
        if (status === 'unknown') return t.issue_godot_unknown;
        return t.issue_godot_disconnected;
      }
      if (dep.id === 'blender') {
        if (status === 'not-installed') return t.issue_blender_not_installed;
        if (reason === 'mcp-not-installed') return t.issue_blender_bridge_missing;
        if (reason === 'bridge-not-listening') return t.issue_blender_disconnected;
        if (status === 'unknown') return t.issue_blender_unknown;
        if (reason === 'mcp-not-ready' || reason === 'mcp-tools-missing') return t.issue_blender_not_registered;
        return t.issue_blender_disconnected;
      }
      if (dep.id === 'unreal') {
        if (status === 'unknown') return t.issue_unreal_unknown;
        if (reason === 'endpoint-timeout') return t.issue_unreal_timeout;
        return t.issue_unreal_disconnected;
      }
      if (dep.id === 'unity') {
        if (status === 'not-installed') return t.issue_unity_not_installed;
        if (reason === 'mcp-not-installed') return t.issue_unity_mcp_missing;
        if (status === 'unknown') return t.issue_unity_unknown;
        return t.issue_unity_disconnected;
      }
      return t.issue_generic;
    }

    function envFallbackGuidance(dep, lang) {
      const t = envText(lang);
      if (!dep || dep.status === 'available') return t.manual_ready;
      const reason = dep.reason || '';
      if (dep.id === 'godot') return dep.status === 'unknown' ? t.manual_godot_unknown : t.manual_godot_missing;
      if (dep.id === 'blender') {
        if (dep.status === 'not-installed') return t.manual_blender_install;
        if (dep.status === 'unknown') return t.manual_blender_unknown;
        if (reason === 'mcp-not-installed' || reason === 'mcp-not-ready') return t.manual_blender_bridge;
        return t.manual_blender_editor;
      }
      if (dep.id === 'unreal') return dep.status === 'unknown' ? t.manual_unreal_unknown : t.manual_unreal_missing;
      if (dep.id === 'unity') return dep.installed === true && dep.status === 'disconnected' ? t.manual_unity_offline : t.manual_unity_install;
      return t.manual_ready;
    }

    function envFacts(dep, t) {
      if (!dep) return [];
      const facts = [];
      if (dep.id === 'godot') {
        facts.push(dep.engineFound ? t.fact_engineFound : t.fact_engineMissing);
        facts.push(dep.toolsPresent ? t.fact_toolsOn : dep.toolsKnown === false ? t.fact_toolsUnknown : t.fact_toolsOff);
      } else if (dep.id === 'blender') {
        facts.push(dep.engineFound ? t.fact_engineFound : t.fact_engineMissing);
        facts.push(dep.bridgeInstalled ? t.fact_bridgeInstalled : t.fact_bridgeMissing);
        if (dep.bridgeInstalled || dep.toolsPresent) {
          facts.push(dep.bridgeProbe === 'reachable'
            ? t.fact_bridgeReachable
            : dep.bridgeProbe === 'unreachable' ? t.fact_bridgeUnreachable : t.fact_bridgeUnknown);
        }
      } else if (dep.id === 'unreal') {
        facts.push(t.fact_experimental);
        facts.push(dep.endpointProbe === 'reachable' ? t.fact_endpointOn : t.fact_endpointOff);
      } else if (dep.id === 'unity') {
        facts.push(dep.engineFound ? t.fact_engineFound : t.fact_engineMissing);
        if (dep.status !== 'available') facts.push(t.fact_unityOffline);
        else facts.push(t.fact_toolsOn);
      }
      return facts;
    }

    const ENV_STYLE = [
      '.dsh-em-wrap{box-sizing:border-box;width:100%;max-width:var(--dsh-chat-content-width,760px);margin:0 auto;padding:0 16px 4px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsh-em-miniWrap{display:flex;justify-content:flex-end;padding-top:1px;padding-bottom:0}',
      '.dsh-em-strip{display:flex;align-items:center;flex-wrap:wrap;gap:1px 8px;min-height:20px}',
      '.dsh-em-dot{display:inline-block;width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-state-warning-primary,#d9a441);opacity:.85}',
      '.dsh-em-text{min-width:0;overflow-wrap:anywhere}',
      '.dsh-em-link{appearance:none;border:0;background:transparent;padding:1px 0;margin:0;color:inherit;font:inherit;line-height:inherit;cursor:pointer;text-decoration:underline;text-decoration-color:rgba(128,128,128,.45);text-underline-offset:2px}',
      '.dsh-em-link:hover:not(:disabled){color:var(--dsw-alias-label-primary)}',
      '.dsh-em-link:disabled{opacity:.55;cursor:default}',
      '.dsh-em-link[data-kind="primary"]{color:var(--dsw-alias-state-business-primary,var(--dsw-alias-label-primary))}',
      '.dsh-em-link:focus-visible,.dsh-em-mini:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,currentColor);outline-offset:2px;border-radius:3px}',
      '.dsh-em-mini{appearance:none;border:0;background:transparent;padding:1px 2px;margin:0;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary));font:inherit;font-size:11px;line-height:16px;opacity:.72;cursor:pointer}',
      '.dsh-em-mini:hover{opacity:1;color:var(--dsw-alias-label-secondary)}',
      '.dsh-em-panel{margin:4px 0 2px;padding:10px 12px 9px;border:0.5px solid var(--dsw-alias-settings-card-stroke,rgba(128,128,128,.32));border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-settings-card-fill,rgba(128,128,128,.06));color:var(--dsw-alias-label-primary);box-shadow:none}',
      '.dsh-em-panelHead{display:flex;align-items:flex-start;justify-content:space-between;gap:8px 12px;flex-wrap:wrap}',
      '.dsh-em-titleBox{min-width:180px;flex:1 1 260px}',
      '.dsh-em-title{display:block;font-size:12px;line-height:18px;font-weight:600}',
      '.dsh-em-sub{display:block;margin-top:1px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.dsh-em-topActions{display:flex;align-items:center;gap:10px;flex:none;padding-top:1px}',
      '.dsh-em-notice{margin:6px 0 0;padding:5px 8px;border-radius:var(--dsw-radius-sm,6px);background:rgba(128,128,128,.08);font-size:11px;line-height:16px;overflow-wrap:anywhere}',
      '.dsh-em-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:8px}',
      '@media(max-width:620px){.dsh-em-grid{grid-template-columns:1fr}}',
      '.dsh-em-card{min-width:0;padding:8px 10px;border:0.5px solid var(--dsw-alias-settings-card-stroke,rgba(128,128,128,.28));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-layer-2,transparent)}',
      '.dsh-em-cardHead{display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.dsh-em-cardName{font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dsh-em-badge{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.dsh-em-badge[data-status="available"]{color:var(--dsw-alias-state-success-primary,#4f9f78)}',
      '.dsh-em-badge[data-status="disconnected"],.dsh-em-badge[data-status="unknown"]{color:var(--dsw-alias-state-warning-primary,var(--dsw-alias-label-secondary))}',
      '.dsh-em-facts{margin-top:4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.dsh-em-fact{display:block}',
      '.dsh-em-guide{margin-top:5px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
      '.dsh-em-install{margin-top:4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.dsh-em-foot{display:flex;align-items:center;justify-content:space-between;gap:6px 12px;flex-wrap:wrap;margin-top:8px}',
      '.dsh-em-note{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);flex:1 1 260px;min-width:0}',
      '.dsh-em-footActions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:11px;line-height:16px}',
      '.dsh-em-muted{color:var(--dsw-alias-label-secondary)}',
      '@media(prefers-reduced-motion:no-preference){.dsh-em-link,.dsh-em-mini{transition:color .12s ease,opacity .12s ease}}',
    ].join('');

    function EnvDoctorCard({ dep, lang, t }) {
      const status = dep.status || 'unknown';
      const statusLabel = t['status_' + String(status).replace(/-/g, '_')] || t.status_unknown;
      const facts = envFacts(dep, t);
      const guidance = dep.guidance && typeof dep.guidance[lang] === 'string' && dep.guidance[lang]
        ? dep.guidance[lang]
        : envFallbackGuidance(dep, lang);
      return h(
        'div',
        { className: 'dsh-em-card', 'data-env-dep': dep.id, 'data-env-status': status },
        h(
          'div',
          { className: 'dsh-em-cardHead' },
          h('span', { className: 'dsh-em-cardName' }, t['dep_' + dep.id] || dep.name || dep.id),
          h('span', { className: 'dsh-em-badge', 'data-status': status }, statusLabel),
        ),
        h('div', { className: 'dsh-em-facts' }, ...facts.map((fact, index) => h('span', { key: index, className: 'dsh-em-fact' }, fact))),
        h('div', { className: 'dsh-em-guide' }, guidance),
        h('div', { className: 'dsh-em-install' }, t.autoInstall),
      );
    }

    function EnvDoctorInner(props) {
      const { sessionId, active, preset, lang, t } = props;
      const [dismissed, setDismissed] = React.useState(() => envDismissedInThisSession(sessionId));
      const [open, setOpen] = React.useState(false);
      const [data, setData] = React.useState(null);
      const [error, setError] = React.useState('');
      const [loading, setLoading] = React.useState(false);
      const requestSeq = React.useRef(0);

      const runCheck = React.useCallback(async (fresh) => {
        if (!active || !sessionId) return;
        const seq = ++requestSeq.current;
        setLoading(true);
        setError('');
        try {
          const result = await fetchEnvStatus(fresh === true);
          if (seq !== requestSeq.current) return;
          setData(result);
        } catch (err) {
          if (seq !== requestSeq.current) return;
          setError(envErrorMessage(err));
        } finally {
          if (seq === requestSeq.current) setLoading(false);
        }
      }, [active, sessionId]);

      React.useEffect(() => {
        if (!active) return undefined;
        runCheck(false);
        return () => {
          requestSeq.current += 1;
        };
      }, [active, runCheck]);

      if (!active) return null;

      const deps = data && Array.isArray(data.dependencies) ? data.dependencies : [];
      const missing = data ? selectEnvWarnings(preset, deps) : [];
      const missingText = missing.map((dep) => envIssueText(dep, t)).join(lang === 'zh' ? '、' : ', ');
      const dismiss = () => {
        envRememberDismissed(sessionId);
        setDismissed(true);
        setOpen(false);
      };
      const style = h('style', null, ENV_STYLE);

      if (open) {
        return h(
          'div',
          { className: 'dsh-em-wrap', 'data-dsh-env-doctor': 'panel', 'data-env-panel': 'open' },
          style,
          h(
            'div',
            { className: 'dsh-em-panel', role: 'region', 'aria-label': t.title },
            h(
              'div',
              { className: 'dsh-em-panelHead' },
              h(
                'div',
                { className: 'dsh-em-titleBox' },
                h('span', { className: 'dsh-em-title' }, t.title),
                h('span', { className: 'dsh-em-sub' }, t.subtitle),
              ),
              h(
                'div',
                { className: 'dsh-em-topActions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-em-link',
                    'data-kind': 'primary',
                    'data-env-action': 'recheck',
                    disabled: loading,
                    onClick: () => runCheck(true),
                  },
                  loading ? t.checking : t.recheck,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-em-link',
                    'data-env-action': 'collapse',
                    onClick: () => setOpen(false),
                  },
                  t.collapse,
                ),
              ),
            ),
            error
              ? h(
                'div',
                { className: 'dsh-em-notice', role: 'alert', 'data-env-error': 'true' },
                (data ? t.stale : t.panelError) + ' ' + error,
              )
              : null,
            loading && data
              ? h('div', { className: 'dsh-em-notice', role: 'status', 'data-env-loading': 'true' }, t.refreshing)
              : null,
            deps.length
              ? h('div', { className: 'dsh-em-grid' }, ...deps.map((dep) => h(EnvDoctorCard, { key: dep.id, dep, lang, t })))
              : h('div', { className: 'dsh-em-notice' }, t.noData),
            h(
              'div',
              { className: 'dsh-em-foot' },
              h('span', { className: 'dsh-em-note' }, t.securityNote),
              h(
                'div',
                { className: 'dsh-em-footActions' },
                dismissed
                  ? h('span', { className: 'dsh-em-muted', 'data-env-dismissed': 'true' }, t.dismissed)
                  : h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-em-link',
                      'data-env-action': 'proceed',
                      title: t.proceedTitle,
                      onClick: dismiss,
                    },
                    t.proceedLong,
                  ),
              ),
            ),
          ),
        );
      }

      if (!data && !error) return null;

      if (!dismissed && error && !data) {
        return h(
          'div',
          { className: 'dsh-em-wrap', 'data-dsh-env-doctor': 'error', 'data-env-error': 'true' },
          style,
          h(
            'div',
            { className: 'dsh-em-strip', role: 'status' },
            h('span', { className: 'dsh-em-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'dsh-em-text' }, t.errorPrefix + error),
            h(
              'button',
              { type: 'button', className: 'dsh-em-link', 'data-env-action': 'retry', disabled: loading, onClick: () => runCheck(true) },
              loading ? t.checking : t.retry,
            ),
            h(
              'button',
              { type: 'button', className: 'dsh-em-link', 'data-env-action': 'proceed', title: t.proceedTitle, onClick: dismiss },
              t.proceed,
            ),
          ),
        );
      }

      if (!dismissed && missing.length > 0) {
        return h(
          'div',
          { className: 'dsh-em-wrap', 'data-dsh-env-doctor': 'warning' },
          style,
          h(
            'div',
            { className: 'dsh-em-strip', role: 'status' },
            h('span', { className: 'dsh-em-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'dsh-em-text' }, t.warnPrefix + missingText),
            h(
              'button',
              { type: 'button', className: 'dsh-em-link', 'data-kind': 'primary', 'data-env-action': 'view', onClick: () => setOpen(true) },
              t.view,
            ),
            h(
              'button',
              { type: 'button', className: 'dsh-em-link', 'data-env-action': 'proceed', title: t.proceedTitle, onClick: dismiss },
              t.proceed,
            ),
          ),
        );
      }

      return h(
        'div',
        { className: 'dsh-em-wrap dsh-em-miniWrap', 'data-dsh-env-doctor': 'mini' },
        style,
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-em-mini',
            'data-env-action': 'open',
            title: t.entryTitle,
            'aria-label': t.entryTitle,
            onClick: () => setOpen(true),
          },
          t.entry,
        ),
      );
    }

    function EnvDoctorDock(props) {
      const sessionId = (props && typeof props.sessionId === 'string' && props.sessionId)
        || (props && props.session && (props.session.sessionId || props.session.id))
        || '';
      const t = envText(chooseEnvLang());
      const lang = chooseEnvLang();
      const hasProjection = Boolean(props && typeof props.useProjection === 'function');
      let projectedPreset;
      if (hasProjection) projectedPreset = props.useProjection('agentPreset');
      let preset = typeof projectedPreset === 'string' ? projectedPreset : null;
      let active = Boolean(sessionId) && (hasProjection ? preset !== null && ENV_GAME_PRESET.test(preset) : true);
      const innerProps = { sessionId, active, preset, lang, t };
      return h(EnvDoctorInner, { key: sessionId || 'no-session', ...innerProps });
    }

    /** 删除会话：移到隔离目录（可恢复），不做物理删除。 */
    async function deleteSession(sessionId) {
      const ok = window.confirm(
        '删除这个会话？\n\n' +
          '它会被移到 .dsh\\sessions-trash\\<时间戳>\\，可以从那里恢复；\n' +
          '确认不要了再手动清理该目录。',
      );
      if (!ok) return;
      try {
        const r = await postJson('/dsh-session-delete/delete', { sessionId });
        if (!r || r.ok !== true) {
          window.alert('删除失败：' + ((r && r.error) || '未知错误'));
          return;
        }
        window.alert(
          r.removed > 0
            ? '已移到隔离目录：\n' + (r.trashPath || '') + '\n\n刷新页面后该会话就会从列表消失。'
            : '没有找到这个会话的目录（可能已经删过了）。',
        );
      } catch (e) {
        window.alert('删除失败：' + ((e && e.message) || String(e)));
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            { name: 'conversation.composer.dock', id: 'dsh-dev-modes', order: 4 },
            DevModeSwitch,
          ),
        );

        // Engine environment doctor: its own full-width entry above the composer,
        // separate from the existing composer-dock control. It renders
        // nothing outside game presets and never wraps or hides other slots.
        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            { name: 'conversation.input.dock', id: ENV_SLOT_ID, order: 20 },
            EnvDoctorDock,
          ),
        );

        // 会话右键菜单：删除会话
        ctx.inject(['contextMenus'], (c) => {
          c.effect(() =>
            c.contextMenus.register({
              id: 'session.delete',
              target: 'session',
              order: 300,
              observe: () => [],
              resolve(target) {
                const sessionId = target && target.sessionId;
                if (!sessionId) return [];
                return [
                  {
                    id: 'delete',
                    label: '删除会话',
                    run: () => deleteSession(sessionId),
                  },
                ];
              },
            }),
          );
        });
      },
      __internals: {
        ENV_API,
        ENV_SLOT_ID,
        ENV_DISMISS_PREFIX,
        ENV_TEXT,
        EnvDoctorDock,
        envText,
        chooseEnvLang,
        envDismissKey,
        envDismissedInThisSession,
        envRememberDismissed,
        fetchEnvStatus,
        selectEnvWarnings,
        envIssueText,
        envFacts,
        envFallbackGuidance,
      },
    };
  },
});
