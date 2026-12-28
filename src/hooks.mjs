import fs from 'node:fs';
import path from 'node:path';

/**
 * Extracts a target file path from Claude Code PostToolUse or Cursor hook JSON payloads.
 */
export function parseHookPayload(rawStdin) {
  if (!rawStdin || !rawStdin.trim()) return null;
  let payload;
  try {
    payload = JSON.parse(rawStdin);
  } catch {
    return null;
  }

  const candidates = [
    payload?.tool_input?.file_path,
    payload?.tool_input?.path,
    payload?.file_path,
    payload?.path,
    payload?.tool_response?.filePath,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return null;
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

function hasCommand(hooksList, command) {
  return hooksList.some((entry) => {
    if (!entry) return false;
    if (entry.command === command) return true;
    if (Array.isArray(entry.hooks)) {
      return entry.hooks.some((h) => h && h.command === command);
    }
    return false;
  });
}

/**
 * Merges a Claude Code PostToolUse hook into .claude/settings.json without overwriting existing hooks.
 */
export function writeClaudeHook(cwd, command) {
  const settingsPath = path.join(cwd, '.claude', 'settings.json');
  const settings = readJsonOrEmpty(settingsPath);
  if (!settings.hooks || typeof settings.hooks !== 'object') settings.hooks = {};
  if (!Array.isArray(settings.hooks.PostToolUse)) settings.hooks.PostToolUse = [];

  if (!hasCommand(settings.hooks.PostToolUse, command)) {
    settings.hooks.PostToolUse.push({
      matcher: 'Edit|Write|MultiEdit',
      hooks: [{ type: 'command', command }],
    });
  }

  writeJson(settingsPath, settings);
  return settingsPath;
}

/**
 * Merges a Cursor afterFileEdit hook into .cursor/hooks.json without overwriting existing hooks.
 */
export function writeCursorHook(cwd, command) {
  const hooksPath = path.join(cwd, '.cursor', 'hooks.json');
  const config = readJsonOrEmpty(hooksPath);
  if (!config.version) config.version = 1;
  if (!config.hooks || typeof config.hooks !== 'object') config.hooks = {};
  if (!Array.isArray(config.hooks.afterFileEdit)) config.hooks.afterFileEdit = [];

  if (!hasCommand(config.hooks.afterFileEdit, command)) {
    config.hooks.afterFileEdit.push({ command });
  }

  writeJson(hooksPath, config);
  return hooksPath;
}
