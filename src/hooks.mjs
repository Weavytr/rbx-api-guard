import fs from 'node:fs';
import path from 'node:path';

const AGENTS_MD_MARKER = '## Roblox API Verification (rbx-api-guard)';

function detectAgent(payload, agentHint = 'auto') {
  if (agentHint && agentHint !== 'auto') return agentHint;
  if (payload?.clineVersion) return 'cline';
  if (typeof payload?.toolArgs === 'string' || payload?.hookEventName === 'preToolUse' || payload?.hookEventName === 'postToolUse') {
    return 'copilot';
  }
  if (payload?.hook_event_name === 'BeforeTool' || payload?.hook_event_name === 'AfterTool') {
    return 'gemini';
  }
  if (payload?.hook_event_name === 'beforeMCPExecution' || payload?.hook_event_name === 'afterFileEdit') {
    return 'cursor';
  }
  if (payload?.agent_action_name === 'pre_mcp_tool_use' || payload?.agent_action_name === 'post_write_code') {
    return 'windsurf';
  }
  return 'claude';
}

function normalizeToolInput(payload) {
  const raw =
    payload?.tool_input ??
    payload?.toolInput ??
    payload?.tool_info ??
    payload?.arguments ??
    payload?.toolArgs;

  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? raw : {};
}

/**
 * Parses hook stdin JSON from Claude Code, Cursor, Windsurf, Gemini CLI, Codex, Copilot, or Cline.
 * Detects both local file edits and Roblox Studio MCP tool calls (execute_luau / run_code / multi_edit).
 */
export function parseHookEvent(rawStdin, agentHint = 'auto') {
  if (!rawStdin || !rawStdin.trim()) {
    return { agent: agentHint === 'auto' ? 'claude' : agentHint, hookEvent: '', kind: 'none' };
  }

  let payload;
  try {
    payload = JSON.parse(rawStdin);
  } catch {
    return { agent: agentHint === 'auto' ? 'claude' : agentHint, hookEvent: '', kind: 'none' };
  }

  const agent = detectAgent(payload, agentHint);
  const hookEvent =
    payload?.hook_event_name ||
    payload?.hookEventName ||
    payload?.hookName ||
    payload?.agent_action_name ||
    '';
  const toolName = payload?.tool_name || payload?.toolName || payload?.tool || '';
  const toolInput = normalizeToolInput(payload);

  // 1. Studio MCP code execution (execute_luau / run_code)
  const isMcpPreHook =
    hookEvent === 'beforeMCPExecution' ||
    hookEvent === 'pre_mcp_tool_use' ||
    hookEvent === 'PreToolUse' ||
    hookEvent === 'BeforeTool' ||
    hookEvent === 'preToolUse';

  if (
    /(?:^|__)(?:execute_luau|run_code)$/i.test(toolName) ||
    (isMcpPreHook && typeof toolInput?.code === 'string' && toolInput.code.trim().length > 0)
  ) {
    const dm = toolInput?.datamodel_type;
    return {
      agent,
      hookEvent,
      kind: 'code',
      code: toolInput.code,
      label: toolName ? `studio:${toolName.split('__').pop()}` : 'studio:execute_luau',
      context: dm === 'Edit' ? 'plugin' : 'game',
      side: dm === 'Server' ? 'server' : dm === 'Client' ? 'client' : 'shared',
      datamodelType: dm || '',
    };
  }

  // 2. Studio MCP multi_edit
  if (/(?:^|__)multi_edit$/i.test(toolName) && Array.isArray(toolInput?.edits)) {
    const edits = toolInput.edits
      .map((e) => e?.new_string)
      .filter((s) => typeof s === 'string' && s.length > 0);
    return {
      agent,
      hookEvent,
      kind: 'edits',
      edits,
      filePath: typeof toolInput?.file_path === 'string' ? toolInput.file_path : 'studio:multi_edit',
      className: typeof toolInput?.className === 'string' ? toolInput.className : '',
      context: 'game',
    };
  }

  // 3. Local file edit
  const candidates = [
    toolInput?.file_path,
    toolInput?.path,
    toolInput?.target_file,
    payload?.file_path,
    payload?.path,
    payload?.tool_response?.filePath,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) {
      return { agent, hookEvent, kind: 'file', filePath: candidate };
    }
  }

  return { agent, hookEvent, kind: 'none' };
}

/**
 * Backward-compatible helper returning only the edited file path from hook stdin JSON.
 */
export function parseHookPayload(rawStdin) {
  const event = parseHookEvent(rawStdin);
  return event.kind === 'file' ? event.filePath : null;
}

function formatErrorBlock(errors) {
  const lines = [`rbx-api-guard found ${errors.length} issue(s):`];
  for (const f of errors) {
    lines.push(`  ${f.file}:${f.line}:${f.column}: [${f.severity}] ${f.message}`);
  }
  return lines.join('\n');
}

/**
 * Formats exit code, stdout, and stderr to match each AI agent's hook contract.
 */
export function formatHookResponse(event, errors) {
  const agent = event?.agent || 'claude';
  const hookEvent = event?.hookEvent || '';
  const isMcp = event?.kind === 'code' || event?.kind === 'edits';

  if (!errors || errors.length === 0) {
    if (agent === 'gemini') {
      return { exitCode: 0, stdout: JSON.stringify({ decision: 'allow' }), stderr: '' };
    }
    if (agent === 'cursor' && (hookEvent === 'beforeMCPExecution' || isMcp)) {
      return { exitCode: 0, stdout: JSON.stringify({ permission: 'allow' }), stderr: '' };
    }
    if (agent === 'copilot' && (hookEvent === 'preToolUse' || isMcp)) {
      return { exitCode: 0, stdout: JSON.stringify({ permissionDecision: 'allow' }), stderr: '' };
    }
    if (agent === 'cline') {
      return { exitCode: 0, stdout: JSON.stringify({ cancel: false }), stderr: '' };
    }
    return { exitCode: 0, stdout: '', stderr: '' };
  }

  const msg = formatErrorBlock(errors);

  if (agent === 'gemini') {
    return {
      exitCode: 0,
      stdout: JSON.stringify({ decision: 'deny', reason: msg, systemMessage: msg }),
      stderr: '',
    };
  }
  if (agent === 'cursor' && (hookEvent === 'beforeMCPExecution' || isMcp)) {
    return {
      exitCode: 0,
      stdout: JSON.stringify({ permission: 'deny', agent_message: msg, user_message: msg }),
      stderr: '',
    };
  }
  if (agent === 'copilot') {
    return {
      exitCode: 0,
      stdout: JSON.stringify({ permissionDecision: 'deny', permissionDecisionReason: msg }),
      stderr: '',
    };
  }
  if (agent === 'cline') {
    return {
      exitCode: 0,
      stdout: JSON.stringify({ cancel: true, errorMessage: msg }),
      stderr: '',
    };
  }

  // Claude Code, Cursor afterFileEdit, Windsurf, Codex, and default
  return { exitCode: 2, stdout: '', stderr: msg };
}

function readJsonOrEmpty(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function commandMatches(entry, command) {
  if (!entry) return false;
  if (typeof entry.command === 'string' && entry.command === command) return true;
  if (Array.isArray(entry.command) && Array.isArray(command)) {
    return entry.command.length === command.length && entry.command.every((v, i) => v === command[i]);
  }
  if (Array.isArray(entry.hooks)) {
    return entry.hooks.some((h) => commandMatches(h, command));
  }
  return false;
}

function hasCommand(hooksList, command) {
  return hooksList.some((entry) => commandMatches(entry, command));
}

function appendMatcherHook(hooksList, matcher, command) {
  if (hasCommand(hooksList, command)) return;
  hooksList.push({
    matcher,
    hooks: [{ type: 'command', command }],
  });
}

/**
 * Merges Claude Code PostToolUse + Studio MCP PreToolUse hooks into .claude/settings.json.
 */
export function writeClaudeHook(cwd, baseCmd) {
  const command = baseCmd.includes('--agent') ? baseCmd : `${baseCmd} --agent claude`;
  const settingsPath = path.join(cwd, '.claude', 'settings.json');
  const settings = readJsonOrEmpty(settingsPath);
  if (!settings.hooks || typeof settings.hooks !== 'object') settings.hooks = {};
  if (!Array.isArray(settings.hooks.PostToolUse)) settings.hooks.PostToolUse = [];
  if (!Array.isArray(settings.hooks.PreToolUse)) settings.hooks.PreToolUse = [];

  appendMatcherHook(settings.hooks.PostToolUse, 'Edit|Write|MultiEdit', command);
  appendMatcherHook(settings.hooks.PreToolUse, 'mcp__.*__(multi_edit|execute_luau|run_code)', command);

  writeJson(settingsPath, settings);
  return settingsPath;
}

/**
 * Merges Cursor afterFileEdit + beforeMCPExecution hooks into .cursor/hooks.json.
 */
export function writeCursorHook(cwd, baseCmd) {
  const command = baseCmd.includes('--agent') ? baseCmd : `${baseCmd} --agent cursor`;
  const hooksPath = path.join(cwd, '.cursor', 'hooks.json');
  const config = readJsonOrEmpty(hooksPath);
  if (!config.version) config.version = 1;
  if (!config.hooks || typeof config.hooks !== 'object') config.hooks = {};
  if (!Array.isArray(config.hooks.afterFileEdit)) config.hooks.afterFileEdit = [];
  if (!Array.isArray(config.hooks.beforeMCPExecution)) config.hooks.beforeMCPExecution = [];

  if (!hasCommand(config.hooks.afterFileEdit, command)) {
    config.hooks.afterFileEdit.push({ command });
  }
  if (!hasCommand(config.hooks.beforeMCPExecution, command)) {
    config.hooks.beforeMCPExecution.push({ command, timeout: 10 });
  }

  writeJson(hooksPath, config);
  return hooksPath;
}

/**
 * Merges Windsurf post_write_code + pre_mcp_tool_use hooks into .windsurf/hooks.json.
 */
export function writeWindsurfHook(cwd, baseCmdParts) {
  const cmdArr = [...baseCmdParts, '--agent', 'windsurf'];
  const hooksPath = path.join(cwd, '.windsurf', 'hooks.json');
  const config = readJsonOrEmpty(hooksPath);
  if (!config.hooks || typeof config.hooks !== 'object') config.hooks = {};
  if (!Array.isArray(config.hooks.post_write_code)) config.hooks.post_write_code = [];
  if (!Array.isArray(config.hooks.pre_mcp_tool_use)) config.hooks.pre_mcp_tool_use = [];

  if (!hasCommand(config.hooks.post_write_code, cmdArr)) {
    config.hooks.post_write_code.push({ command: cmdArr, timeout: 10000 });
  }
  if (!hasCommand(config.hooks.pre_mcp_tool_use, cmdArr)) {
    config.hooks.pre_mcp_tool_use.push({ command: cmdArr, timeout: 10000 });
  }

  writeJson(hooksPath, config);
  return hooksPath;
}

/**
 * Merges Gemini CLI AfterTool + BeforeTool hooks into .gemini/settings.json.
 */
export function writeGeminiHook(cwd, baseCmd) {
  const command = baseCmd.includes('--agent') ? baseCmd : `${baseCmd} --agent gemini`;
  const settingsPath = path.join(cwd, '.gemini', 'settings.json');
  const settings = readJsonOrEmpty(settingsPath);
  if (!settings.hooks || typeof settings.hooks !== 'object') settings.hooks = {};
  if (!Array.isArray(settings.hooks.AfterTool)) settings.hooks.AfterTool = [];
  if (!Array.isArray(settings.hooks.BeforeTool)) settings.hooks.BeforeTool = [];

  appendMatcherHook(settings.hooks.AfterTool, 'write_file|replace|edit_file', command);
  appendMatcherHook(settings.hooks.BeforeTool, '.*(multi_edit|execute_luau|run_code).*', command);

  writeJson(settingsPath, settings);
  return settingsPath;
}

/**
 * Merges OpenAI Codex CLI PostToolUse + PreToolUse hooks into .codex/hooks.json.
 */
export function writeCodexHook(cwd, baseCmd) {
  const command = baseCmd.includes('--agent') ? baseCmd : `${baseCmd} --agent codex`;
  const hooksPath = path.join(cwd, '.codex', 'hooks.json');
  const config = readJsonOrEmpty(hooksPath);
  if (!config.hooks || typeof config.hooks !== 'object') config.hooks = {};
  if (!Array.isArray(config.hooks.PostToolUse)) config.hooks.PostToolUse = [];
  if (!Array.isArray(config.hooks.PreToolUse)) config.hooks.PreToolUse = [];

  appendMatcherHook(config.hooks.PostToolUse, 'apply_patch|write_file|edit_file', command);
  appendMatcherHook(config.hooks.PreToolUse, '.*(multi_edit|execute_luau|run_code).*', command);

  writeJson(hooksPath, config);
  return hooksPath;
}

/**
 * Writes GitHub Copilot CLI hooks into .github/hooks/rbx-api-guard.json.
 */
export function writeCopilotHook(cwd, baseCmd) {
  const command = baseCmd.includes('--agent') ? baseCmd : `${baseCmd} --agent copilot`;
  const hooksPath = path.join(cwd, '.github', 'hooks', 'rbx-api-guard.json');
  const config = readJsonOrEmpty(hooksPath);
  if (!config.version) config.version = 1;
  if (!config.hooks || typeof config.hooks !== 'object') config.hooks = {};
  if (!Array.isArray(config.hooks.preToolUse)) config.hooks.preToolUse = [];
  if (!Array.isArray(config.hooks.postToolUse)) config.hooks.postToolUse = [];

  if (!hasCommand(config.hooks.preToolUse, command)) {
    config.hooks.preToolUse.push({ type: 'command', command, timeoutSec: 10 });
  }
  if (!hasCommand(config.hooks.postToolUse, command)) {
    config.hooks.postToolUse.push({ type: 'command', command, timeoutSec: 10 });
  }

  writeJson(hooksPath, config);
  return hooksPath;
}

/**
 * Writes Cline hooks into .clinerules/hooks/rbx-api-guard.json.
 */
export function writeClineHook(cwd, baseCmd) {
  const command = baseCmd.includes('--agent') ? baseCmd : `${baseCmd} --agent cline`;
  const hooksPath = path.join(cwd, '.clinerules', 'hooks', 'rbx-api-guard.json');
  const config = readJsonOrEmpty(hooksPath);
  if (!config.hooks || typeof config.hooks !== 'object') config.hooks = {};
  if (!Array.isArray(config.hooks.PreToolUse)) config.hooks.PreToolUse = [];
  if (!Array.isArray(config.hooks.PostToolUse)) config.hooks.PostToolUse = [];

  if (!hasCommand(config.hooks.PreToolUse, command)) {
    config.hooks.PreToolUse.push({
      matcher: 'editFiles|write_to_file|execute_luau|multi_edit|run_code',
      type: 'command',
      command,
      timeout: 15,
    });
  }
  if (!hasCommand(config.hooks.PostToolUse, command)) {
    config.hooks.PostToolUse.push({
      matcher: 'editFiles|write_to_file',
      type: 'command',
      command,
      timeout: 15,
    });
  }

  writeJson(hooksPath, config);
  return hooksPath;
}

/**
 * Appends concise agent guidance to AGENTS.md (works with Codex, Aider, OpenCode, Roo, etc.).
 */
export function writeAgentsMd(cwd) {
  const agentsPath = path.join(cwd, 'AGENTS.md');
  const block = [
    AGENTS_MD_MARKER,
    '',
    'Before finishing edits to `.luau` / `.lua` files or running Roblox Studio MCP code, verify API names, security capabilities, client/server boundaries, and parallel thread safety:',
    '',
    '```bash',
    'npx rbx-api-guard check <edited-file-or-dir>',
    'npx rbx-api-guard lookup <Class.Member | Enum.Name>',
    '```',
    '',
  ].join('\n');

  if (fs.existsSync(agentsPath)) {
    const existing = fs.readFileSync(agentsPath, 'utf8');
    if (existing.includes(AGENTS_MD_MARKER)) return agentsPath;
    const sep = existing.endsWith('\n') ? '\n' : '\n\n';
    fs.writeFileSync(agentsPath, `${existing}${sep}${block}`);
    return agentsPath;
  }

  fs.writeFileSync(agentsPath, `# Agent Instructions\n\n${block}`);
  return agentsPath;
}
