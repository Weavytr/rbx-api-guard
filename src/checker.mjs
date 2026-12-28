import fs from 'node:fs';
import path from 'node:path';
import { MEMBER_FLAGS, MEMBER_KIND, SECURITY_NAMES, THREAD_SAFETY_NAMES } from './dump.mjs';
import { suggestClosest } from './levenshtein.mjs';

const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'Packages',
  'ServerPackages',
  'DevPackages',
  '_Index',
]);

const CONTAINER_CLASSES = new Set([
  'Folder',
  'Model',
  'Tool',
  'Accessory',
  'Configuration',
  'Workspace',
  'DataModel',
  'GuiObject',
  'LayerCollector',
  'Player',
  'Players',
  'ReplicatedStorage',
  'ReplicatedFirst',
  'ServerStorage',
  'ServerScriptService',
  'StarterGui',
  'StarterPack',
  'StarterPlayer',
  'StarterPlayerScripts',
  'StarterCharacterScripts',
  'Lighting',
  'SoundService',
  'Teams',
  'Backpack',
  'PlayerGui',
  'LuaSourceContainer',
]);

const WELL_KNOWN_CHILDREN = new Map([
  ['Humanoid', 'Humanoid'],
  ['HumanoidRootPart', 'BasePart'],
  ['Animator', 'Animator'],
  ['PlayerGui', 'PlayerGui'],
  ['Backpack', 'Backpack'],
]);

const CLASS_ARG_METHODS = new Set([
  'IsA',
  'FindFirstChildOfClass',
  'FindFirstChildWhichIsA',
  'FindFirstAncestorOfClass',
  'FindFirstAncestorWhichIsA',
]);

const CONTEXT_MAX_SECURITY = {
  game: 0,
  plugin: 1,
  roblox: 3,
};

const CLIENT_ONLY_SERVICES = new Set([
  'UserInputService',
  'ContextActionService',
  'HapticService',
  'VRService',
]);

const SERVER_ONLY_SERVICES = new Set([
  'ServerStorage',
  'ServerScriptService',
  'DataStoreService',
  'MemoryStoreService',
  'MessagingService',
]);

const SERVER_FORBIDDEN_RUNSERVICE = new Set([
  'RenderStepped',
  'PreRender',
  'BindToRenderStep',
]);

const MODERN_RUNSERVICE = new Map([
  ['RenderStepped', 'PreRender'],
  ['Stepped', 'PreSimulation'],
  ['Heartbeat', 'PostSimulation'],
]);

const IGNORE_COMMENT_RE = /--\s*(?:rbx-api-guard|api-exists)\s*:\s*ignore\b/i;

function matchLongBracket(src, pos) {
  if (src[pos] !== '[') return -1;
  let eq = 0;
  let i = pos + 1;
  while (src[i] === '=') {
    eq++;
    i++;
  }
  return src[i] === '[' ? eq : -1;
}

function findLongBracketEnd(src, start, eq) {
  const closing = `]${'='.repeat(eq)}]`;
  const idx = src.indexOf(closing, start);
  return idx === -1 ? src.length : idx + closing.length;
}

/**
 * Strips comments and string contents while preserving newlines and offsets.
 * Also captures simple string literals and inline ignore directive lines.
 */
function sanitizeLuau(src) {
  const out = new Array(src.length);
  const stringLiterals = new Set();
  const ignoreLines = new Set();
  const interpolationStack = [];

  let i = 0;
  let line = 1;

  const blank = (from, to) => {
    for (let k = from; k < to; k++) {
      const ch = src[k];
      if (ch === '\n') {
        out[k] = '\n';
        line++;
      } else {
        out[k] = ' ';
      }
    }
  };

  while (i < src.length) {
    const ch = src[i];

    // Inside a backtick interpolated string: '}' resumes string literal text
    if (interpolationStack.length > 0) {
      if (ch === '{') {
        interpolationStack[interpolationStack.length - 1]++;
        out[i] = ch;
        i++;
        continue;
      }
      if (ch === '}') {
        if (interpolationStack[interpolationStack.length - 1] > 0) {
          interpolationStack[interpolationStack.length - 1]--;
          out[i] = ch;
          i++;
          continue;
        }
        interpolationStack.pop();
        out[i] = ' ';
        i++;
        while (i < src.length) {
          const bch = src[i];
          if (bch === '\\' && i + 1 < src.length) {
            blank(i, i + 2);
            i += 2;
            continue;
          }
          if (bch === '`') {
            out[i] = ' ';
            i++;
            break;
          }
          if (bch === '{') {
            interpolationStack.push(0);
            out[i] = ' ';
            i++;
            break;
          }
          if (bch === '\n') {
            out[i] = '\n';
            line++;
          } else {
            out[i] = ' ';
          }
          i++;
        }
        continue;
      }
    }

    // Comments
    if (ch === '-' && src[i + 1] === '-') {
      const eq = matchLongBracket(src, i + 2);
      if (eq !== -1) {
        const end = findLongBracketEnd(src, i + 2 + eq + 2, eq);
        const text = src.slice(i, end);
        if (IGNORE_COMMENT_RE.test(text)) ignoreLines.add(line);
        blank(i, end);
        i = end;
        continue;
      }
      const nl = src.indexOf('\n', i + 2);
      const end = nl === -1 ? src.length : nl;
      if (IGNORE_COMMENT_RE.test(src.slice(i, end))) ignoreLines.add(line);
      blank(i, end);
      i = end;
      continue;
    }

    // Long string literal
    if (ch === '[') {
      const eq = matchLongBracket(src, i);
      if (eq !== -1) {
        const contentStart = i + eq + 2;
        const end = findLongBracketEnd(src, contentStart, eq);
        blank(i, end);
        i = end;
        continue;
      }
    }

    // Quoted string literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out[i] = quote;
      i++;
      const start = i;
      let escaped = false;
      while (i < src.length) {
        const sch = src[i];
        if (escaped) {
          out[i] = sch === '\n' ? '\n' : ' ';
          if (sch === '\n') line++;
          escaped = false;
          i++;
          continue;
        }
        if (sch === '\\') {
          out[i] = ' ';
          escaped = true;
          i++;
          continue;
        }
        if (sch === quote) {
          const val = src.slice(start, i);
          if (val.length > 0 && val.length <= 64 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(val)) {
            stringLiterals.add(val);
          }
          out[i] = quote;
          i++;
          break;
        }
        if (sch === '\n') {
          out[i] = '\n';
          line++;
        } else {
          out[i] = ' ';
        }
        i++;
      }
      continue;
    }

    // Backtick interpolated string
    if (ch === '`') {
      out[i] = ' ';
      i++;
      while (i < src.length) {
        const bch = src[i];
        if (bch === '\\' && i + 1 < src.length) {
          blank(i, i + 2);
          i += 2;
          continue;
        }
        if (bch === '`') {
          out[i] = ' ';
          i++;
          break;
        }
        if (bch === '{') {
          interpolationStack.push(0);
          out[i] = ' ';
          i++;
          break;
        }
        if (bch === '\n') {
          out[i] = '\n';
          line++;
        } else {
          out[i] = ' ';
        }
        i++;
      }
      continue;
    }

    out[i] = ch;
    if (ch === '\n') line++;
    i++;
  }

  return { code: out.join(''), stringLiterals, ignoreLines };
}

function buildLineStarts(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetToLineCol(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  const lineIdx = Math.max(0, hi);
  return { line: lineIdx + 1, column: offset - starts[lineIdx] + 1 };
}

function buildParallelLines(code) {
  const lines = code.split('\n');
  const parallelLines = new Set();
  let inParallel = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const text = lines[idx];
    if (/\btask\.synchronize\s*\(/.test(text) || /^(?:local\s+|const\s+)?function\b/.test(text)) {
      inParallel = false;
    }
    if (inParallel) parallelLines.add(idx + 1);
    if (/\btask\.desynchronize\s*\(/.test(text)) {
      inParallel = true;
    }
  }

  return parallelLines;
}

export function createIndexHelpers(index) {
  const classes = index.classes;
  const enums = index.enums;
  const allClassNames = Object.keys(classes);
  const creatableNames = allClassNames.filter((n) => classes[n].c === 1);
  const serviceNames = allClassNames.filter((n) => classes[n].sv === 1);
  const allEnumNames = Object.keys(enums);
  const enumItemSets = new Map();
  const memberCache = new Map();
  const containerCache = new Map();

  function getEnumItems(enumName) {
    let set = enumItemSets.get(enumName);
    if (!set && enums[enumName]) {
      set = new Set(enums[enumName]);
      enumItemSets.set(enumName, set);
    }
    return set;
  }

  function getAllMembers(className) {
    let map = memberCache.get(className);
    if (map) return map;

    map = new Map();
    let curr = className;
    const seen = new Set();
    while (curr && classes[curr] && !seen.has(curr)) {
      seen.add(curr);
      const cls = classes[curr];
      for (const [name, tuple] of Object.entries(cls.m)) {
        if (!map.has(name)) map.set(name, { tuple, owner: curr });
      }
      curr = cls.s;
    }

    memberCache.set(className, map);
    return map;
  }

  function isContainerClass(className) {
    if (className === 'Instance') return true;
    let cached = containerCache.get(className);
    if (cached !== undefined) return cached;

    let curr = className;
    const seen = new Set();
    let result = false;
    while (curr && classes[curr] && !seen.has(curr)) {
      seen.add(curr);
      if (CONTAINER_CLASSES.has(curr)) {
        result = true;
        break;
      }
      curr = classes[curr].s;
    }

    containerCache.set(className, result);
    return result;
  }

  return {
    classes,
    enums,
    allClassNames,
    creatableNames,
    serviceNames,
    allEnumNames,
    getEnumItems,
    getAllMembers,
    isContainerClass,
  };
}

export function detectScriptContext(filePath, override = 'auto') {
  if (override && override !== 'auto') return override;
  const normalized = filePath.replaceAll('\\', '/').toLowerCase();
  if (
    normalized.endsWith('.plugin.luau') ||
    normalized.endsWith('.plugin.lua') ||
    normalized.includes('/plugins/')
  ) {
    return 'plugin';
  }
  return 'game';
}

export function detectRunSide(filePath, override = 'auto', meta = {}) {
  if (override && override !== 'auto') return override;
  if (meta.datamodelType === 'Server') return 'server';
  if (meta.datamodelType === 'Client') return 'client';
  if (meta.className === 'Script') return 'server';
  if (meta.className === 'LocalScript') return 'client';

  const normalized = filePath.replaceAll('\\', '/').toLowerCase();
  if (
    normalized.endsWith('.server.luau') ||
    normalized.endsWith('.server.lua') ||
    normalized.includes('serverscriptservice') ||
    normalized.includes('serverstorage')
  ) {
    return 'server';
  }
  if (
    normalized.endsWith('.client.luau') ||
    normalized.endsWith('.client.lua') ||
    normalized.endsWith('.local.luau') ||
    normalized.includes('starterplayerscripts') ||
    normalized.includes('startercharacterscripts') ||
    normalized.includes('replicatedfirst') ||
    normalized.includes('startergui')
  ) {
    return 'client';
  }
  return 'shared';
}

function defaultScriptClass(filePath) {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.server.luau') || lower.endsWith('.server.lua')) return 'Script';
  if (lower.endsWith('.client.luau') || lower.endsWith('.client.lua') || lower.endsWith('.local.luau')) {
    return 'LocalScript';
  }
  if (lower.endsWith('.plugin.luau') || lower.endsWith('.plugin.lua')) return 'Script';
  return 'LuaSourceContainer';
}

function collectVarTypes(src, code, helpers, filePath) {
  const varTypes = new Map();
  const ambiguous = new Set();

  const assign = (name, cls) => {
    if (!name || !cls || !helpers.classes[cls] || ambiguous.has(name)) return;
    if (varTypes.has(name) && varTypes.get(name) !== cls) {
      varTypes.delete(name);
      ambiguous.add(name);
      return;
    }
    varTypes.set(name, cls);
  };

  varTypes.set('game', 'DataModel');
  varTypes.set('Game', 'DataModel');
  varTypes.set('workspace', 'Workspace');
  varTypes.set('Workspace', 'Workspace');
  varTypes.set('script', defaultScriptClass(filePath));

  const declRe = /\b(?:local|const)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*([A-Za-z_][A-Za-z0-9_]*)\??)?\s*=\s*([^\n;]+)/g;
  const decls = [];
  let match;
  while ((match = declRe.exec(code)) !== null) {
    const rhsRaw = src
      .slice(match.index + match[0].length - match[3].length, match.index + match[0].length)
      .trim();
    decls.push({ varName: match[1], typeAnnot: match[2], rhsRaw });
  }

  // Pass 1: direct constructors, services, annotations, well-known WaitForChild
  for (const { varName, typeAnnot, rhsRaw } of decls) {
    if (typeAnnot && helpers.classes[typeAnnot]) {
      assign(varName, typeAnnot);
      continue;
    }

    const instMatch = /^Instance\.new\(\s*["']([A-Za-z0-9_]+)["']/.exec(rhsRaw);
    if (instMatch && helpers.classes[instMatch[1]]) {
      assign(varName, instMatch[1]);
      continue;
    }

    const svcMatch = /^(?:game|Game):GetService\(\s*["']([A-Za-z0-9_]+)["']/.exec(rhsRaw);
    if (svcMatch && helpers.classes[svcMatch[1]]) {
      assign(varName, svcMatch[1]);
      continue;
    }

    const findMatch = /:(FindFirstChildOfClass|FindFirstChildWhichIsA|FindFirstAncestorOfClass|FindFirstAncestorWhichIsA)\(\s*["']([A-Za-z0-9_]+)["']/.exec(rhsRaw);
    if (findMatch && helpers.classes[findMatch[2]]) {
      assign(varName, findMatch[2]);
      continue;
    }

    const waitMatch = /:WaitForChild\(\s*["']([A-Za-z0-9_]+)["']/.exec(rhsRaw);
    if (waitMatch && WELL_KNOWN_CHILDREN.has(waitMatch[1])) {
      assign(varName, WELL_KNOWN_CHILDREN.get(waitMatch[1]));
      continue;
    }

    if (/^\{/.test(rhsRaw) || /^function\b/.test(rhsRaw)) {
      if (varTypes.has(varName)) {
        varTypes.delete(varName);
        ambiguous.add(varName);
      }
    }
  }

  // Typed function parameters: function foo(player: Player, part: BasePart?)
  const paramRe = /\bfunction\b[^(]*\(([^)]*)\)/g;
  while ((match = paramRe.exec(code)) !== null) {
    const params = match[1].split(',');
    for (const rawParam of params) {
      const pMatch = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([A-Za-z_][A-Za-z0-9_]*)\??\s*$/.exec(rawParam);
      if (pMatch && helpers.classes[pMatch[2]]) {
        assign(pMatch[1], pMatch[2]);
      }
    }
  }

  // Pass 2: property/return-type chaining (e.g. workspace.CurrentCamera, TweenService:Create, y:Clone())
  for (const { varName, rhsRaw } of decls) {
    if (varTypes.has(varName) || ambiguous.has(varName)) continue;

    const cloneMatch = /^([A-Za-z_][A-Za-z0-9_]*):Clone\(\s*\)/.exec(rhsRaw);
    if (cloneMatch && varTypes.has(cloneMatch[1])) {
      assign(varName, varTypes.get(cloneMatch[1]));
      continue;
    }

    const methodCallMatch = /^([A-Za-z_][A-Za-z0-9_]*):([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(rhsRaw);
    if (methodCallMatch && varTypes.has(methodCallMatch[1])) {
      const recvClass = varTypes.get(methodCallMatch[1]);
      const found = helpers.getAllMembers(recvClass).get(methodCallMatch[2]);
      const retType = found?.tuple[5];
      if (retType && helpers.classes[retType]) {
        assign(varName, retType);
        continue;
      }
    }

    const propChainMatch = /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\b(?!\s*\()/.exec(rhsRaw);
    if (propChainMatch && varTypes.has(propChainMatch[1])) {
      const recvClass = varTypes.get(propChainMatch[1]);
      const found = helpers.getAllMembers(recvClass).get(propChainMatch[2]);
      const valType = found?.tuple[5];
      if (valType && helpers.classes[valType]) {
        assign(varName, valType);
      }
    }
  }

  return varTypes;
}

function formatSuggestion(suggestion) {
  return suggestion ? ` Did you mean ${suggestion}?` : '';
}

function isWriteAccess(code, afterIdx) {
  let i = afterIdx;
  while (i < code.length && (code[i] === ' ' || code[i] === '\t')) i++;
  const ch = code[i];
  const next = code[i + 1];
  if (ch === '=' && next !== '=') return true;
  if (next === '=' && '+-*/%^'.includes(ch)) return true;
  if (ch === '/' && next === '/' && code[i + 2] === '=') return true;
  if (ch === '.' && next === '.' && code[i + 2] === '=') return true;
  return false;
}

function checkMemberSecurity(memberName, owner, tuple, isWrite, maxSec, isMethod = false) {
  const secId = isWrite ? tuple[2] : tuple[1];
  if (secId <= maxSec) return null;
  const secName = SECURITY_NAMES[secId] || 'restricted';
  const access = isMethod ? '' : ` (${isWrite ? 'write' : 'read'})`;
  return {
    rule: 'security-capability',
    severity: 'error',
    message: `${owner}.${memberName}${access} requires ${secName}.`,
  };
}

function checkMemberThreadSafety(memberName, owner, tuple, isWrite, isMethod, inParallel) {
  if (!inParallel) return null;
  const ts = tuple[4] ?? 0;
  if (isMethod && ts === 0) {
    return {
      rule: 'thread-safety',
      severity: 'error',
      message: `${owner}:${memberName}() is ThreadSafety=Unsafe and cannot run in parallel (after task.desynchronize).`,
    };
  }
  if (!isMethod && !isWrite && ts === 0) {
    return {
      rule: 'thread-safety',
      severity: 'error',
      message: `${owner}.${memberName} (read) is ThreadSafety=Unsafe and cannot run in parallel (after task.desynchronize).`,
    };
  }
  if (!isMethod && isWrite && ts !== 2) {
    const tsName = THREAD_SAFETY_NAMES[ts] || 'Unsafe';
    return {
      rule: 'thread-safety',
      severity: 'error',
      message: `${owner}.${memberName} (write) is ThreadSafety=${tsName} and cannot be mutated in parallel (after task.desynchronize).`,
    };
  }
  return null;
}

function checkResolvedMethod(
  offset,
  label,
  className,
  methodName,
  helpers,
  context,
  runSide,
  inParallel,
  report
) {
  const maxSec = CONTEXT_MAX_SECURITY[context] ?? 0;
  const members = helpers.getAllMembers(className);
  const found = members.get(methodName);

  if (!found) {
    const fnNames = [];
    const propNames = [];
    for (const [mName, info] of members) {
      if (info.tuple[0] === MEMBER_KIND.Function) fnNames.push(mName);
      else if (info.tuple[0] === MEMBER_KIND.Property) propNames.push(mName);
    }
    const fnHint = suggestClosest(methodName, fnNames);
    const anyHint = fnHint || suggestClosest(methodName, propNames);
    const extra = !fnHint && anyHint ? ' (property, not a method)' : '';
    report(
      offset,
      'unknown-method',
      `${label}(): ${className} has no method ${methodName}.${formatSuggestion(anyHint ? `${anyHint}${extra}` : null)}`
    );
    return;
  }

  const { tuple, owner } = found;
  if (tuple[0] !== MEMBER_KIND.Function) {
    report(offset, 'not-a-method', `${label}(): ${owner}.${methodName} is not a method.`);
    return;
  }
  if (runSide === 'server' && owner === 'RunService' && SERVER_FORBIDDEN_RUNSERVICE.has(methodName)) {
    report(offset, 'wrong-side', `${label}(): RunService:${methodName}() is client-only and fails on the server.`);
    return;
  }
  if (tuple[3] & MEMBER_FLAGS.NOT_SCRIPTABLE) {
    report(offset, 'not-scriptable', `${label}(): ${owner}.${methodName} is NotScriptable.`);
    return;
  }
  const secErr = checkMemberSecurity(methodName, owner, tuple, false, maxSec, true);
  if (secErr) {
    report(offset, secErr.rule, `${label}(): ${secErr.message}`);
    return;
  }
  const tsErr = checkMemberThreadSafety(methodName, owner, tuple, false, true, inParallel);
  if (tsErr) {
    report(offset, tsErr.rule, `${label}(): ${tsErr.message}`);
  }
}

function checkResolvedProperty(
  offset,
  label,
  className,
  propName,
  isWrite,
  helpers,
  stringLiterals,
  context,
  runSide,
  inParallel,
  checkDeprecated,
  checkModern,
  report
) {
  const maxSec = CONTEXT_MAX_SECURITY[context] ?? 0;
  const members = helpers.getAllMembers(className);
  const found = members.get(propName);

  if (!found) {
    if (helpers.isContainerClass(className) || stringLiterals.has(propName)) return;
    const hint = suggestClosest(propName, members.keys());
    report(
      offset,
      'unknown-property',
      `${label}: ${className} has no property ${propName}.${formatSuggestion(hint)}`
    );
    return;
  }

  const { tuple, owner } = found;
  if (runSide === 'server' && owner === 'Players' && propName === 'LocalPlayer') {
    report(offset, 'wrong-side', `${label}: Players.LocalPlayer is always nil on the server.`);
    return;
  }
  if (runSide === 'server' && owner === 'RunService' && SERVER_FORBIDDEN_RUNSERVICE.has(propName)) {
    report(offset, 'wrong-side', `${label}: RunService.${propName} is client-only and does not fire on the server.`);
    return;
  }
  if (tuple[3] & MEMBER_FLAGS.NOT_SCRIPTABLE) {
    report(offset, 'not-scriptable', `${label}: ${owner}.${propName} is NotScriptable.`);
    return;
  }
  if (isWrite && (tuple[3] & MEMBER_FLAGS.READ_ONLY)) {
    report(offset, 'read-only', `${label}: ${owner}.${propName} is ReadOnly.`);
    return;
  }
  const secErr = checkMemberSecurity(propName, owner, tuple, isWrite, maxSec, false);
  if (secErr) {
    report(offset, secErr.rule, `${label}: ${secErr.message}`);
    return;
  }
  const tsErr = checkMemberThreadSafety(propName, owner, tuple, isWrite, false, inParallel);
  if (tsErr) {
    report(offset, tsErr.rule, `${label}: ${tsErr.message}`);
    return;
  }
  if (checkModern && owner === 'RunService' && MODERN_RUNSERVICE.has(propName)) {
    report(
      offset,
      'legacy-api',
      `${label}: RunService.${propName} is legacy — prefer RunService.${MODERN_RUNSERVICE.get(propName)}.`,
      'warning'
    );
    return;
  }
  if (checkDeprecated && (tuple[3] & MEMBER_FLAGS.DEPRECATED)) {
    const pref = tuple[7] ? ` Use ${tuple[7]} instead.` : '';
    report(offset, 'deprecated', `${label}: ${owner}.${propName} is deprecated.${pref}`, 'warning');
  }
}

/**
 * Checks Luau source code against a compiled v2 API index.
 */
export function checkSource(src, filePath, index, options = {}) {
  const context = detectScriptContext(filePath, options.context);
  const runSide = detectRunSide(filePath, options.side, {
    datamodelType: options.datamodelType,
    className: options.className,
  });
  const checkDeprecated = Boolean(options.deprecated);
  const checkModern = Boolean(options.modern);

  const helpers = options.helpers || createIndexHelpers(index);
  const { code, stringLiterals, ignoreLines } = sanitizeLuau(src);
  const lineStarts = buildLineStarts(src);
  const parallelLines = buildParallelLines(code);
  const varTypes = collectVarTypes(src, code, helpers, filePath);

  const findings = [];
  const seen = new Set();

  const report = (offset, rule, message, severity = 'error') => {
    const { line, column } = offsetToLineCol(lineStarts, offset);
    if (ignoreLines.has(line)) return;
    const key = `${line}:${column}:${rule}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ file: filePath, line, column, rule, severity, message });
  };

  const isParallelAt = (offset) => parallelLines.has(offsetToLineCol(lineStarts, offset).line);

  let match;

  // 1. Instance.new("ClassName") — match call site in sanitized code, read literal from src
  const instNewRe = /\bInstance\.new\(\s*["']/g;
  while ((match = instNewRe.exec(code)) !== null) {
    const nameOffset = match.index + match[0].indexOf('(') + 1;
    const clsMatch = /^Instance\.new\(\s*["']([A-Za-z0-9_]+)["']/.exec(src.slice(match.index));
    if (!clsMatch) continue;
    const className = clsMatch[1];
    const cls = helpers.classes[className];
    if (!cls) {
      const hint = suggestClosest(className, helpers.creatableNames) || suggestClosest(className, helpers.allClassNames);
      report(nameOffset, 'unknown-class', `Instance.new("${className}"): class does not exist.${formatSuggestion(hint)}`);
    } else if (cls.c !== 1) {
      report(nameOffset, 'not-creatable', `Instance.new("${className}"): class is NotCreatable.`);
    }
  }

  // 2. game:GetService("ServiceName") + client/server boundary check
  const getSvcRe = /:GetService\(\s*["']/g;
  while ((match = getSvcRe.exec(code)) !== null) {
    const svcMatch = /^:GetService\(\s*["']([A-Za-z0-9_]+)["']/.exec(src.slice(match.index));
    if (!svcMatch) continue;
    const serviceName = svcMatch[1];
    const cls = helpers.classes[serviceName];
    if (!cls) {
      const hint = suggestClosest(serviceName, helpers.serviceNames);
      report(match.index, 'unknown-service', `GetService("${serviceName}"): service does not exist.${formatSuggestion(hint)}`);
    } else if (cls.sv !== 1) {
      const hint = suggestClosest(serviceName, helpers.serviceNames);
      report(match.index, 'not-a-service', `GetService("${serviceName}"): class is not a Service.${formatSuggestion(hint)}`);
    } else if (runSide === 'server' && CLIENT_ONLY_SERVICES.has(serviceName)) {
      report(match.index, 'wrong-side', `GetService("${serviceName}"): client-only service used on the server.`);
    } else if (runSide === 'client' && SERVER_ONLY_SERVICES.has(serviceName)) {
      report(match.index, 'wrong-side', `GetService("${serviceName}"): server-only service used on the client.`);
    }
  }

  // 3. Class-name string methods: IsA, FindFirstChildOfClass, etc.
  const classArgRe = /:([A-Za-z_][A-Za-z0-9_]*)\(\s*["']/g;
  while ((match = classArgRe.exec(code)) !== null) {
    const methodName = match[1];
    if (!CLASS_ARG_METHODS.has(methodName)) continue;
    const clsMatch = /^:[A-Za-z_][A-Za-z0-9_]*\(\s*["']([A-Za-z0-9_]+)["']/.exec(src.slice(match.index));
    if (!clsMatch) continue;
    const className = clsMatch[1];
    if (!helpers.classes[className]) {
      const hint = suggestClosest(className, helpers.allClassNames);
      report(match.index, 'unknown-class', `:${methodName}("${className}"): class does not exist.${formatSuggestion(hint)}`);
    }
  }

  // 4. Enum.EnumName.ItemName
  const enumRe = /(?<![A-Za-z0-9_.:])Enum\.([A-Za-z_][A-Za-z0-9_]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?/g;
  while ((match = enumRe.exec(code)) !== null) {
    const enumName = match[1];
    const itemName = match[2];
    const items = helpers.getEnumItems(enumName);
    if (!items) {
      const hint = suggestClosest(enumName, helpers.allEnumNames);
      report(match.index, 'unknown-enum', `Enum.${enumName}: enum does not exist.${formatSuggestion(hint ? `Enum.${hint}` : null)}`);
      continue;
    }
    if (itemName && !items.has(itemName)) {
      const hint = suggestClosest(itemName, helpers.enums[enumName]);
      report(
        match.index,
        'unknown-enum-item',
        `Enum.${enumName}.${itemName}: enum item does not exist.${formatSuggestion(hint ? `Enum.${enumName}.${hint}` : null)}`
      );
    }
  }

  // 5. Method calls on typed/inferred receivers: recv:Method(
  const methodRe = /(?<![A-Za-z0-9_.:])([A-Za-z_][A-Za-z0-9_]*):([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  while ((match = methodRe.exec(code)) !== null) {
    const receiver = match[1];
    const methodName = match[2];
    const className = varTypes.get(receiver);
    if (!className) continue;

    if (checkModern && className === 'Humanoid' && methodName === 'LoadAnimation') {
      report(
        match.index,
        'legacy-api',
        `${receiver}:LoadAnimation(): Humanoid:LoadAnimation is deprecated — prefer Animator:LoadAnimation.`,
        'warning'
      );
    }

    checkResolvedMethod(
      match.index,
      `${receiver}:${methodName}`,
      className,
      methodName,
      helpers,
      context,
      runSide,
      isParallelAt(match.index),
      report
    );

    if (checkDeprecated) {
      const found = helpers.getAllMembers(className).get(methodName);
      if (found && found.tuple[0] === MEMBER_KIND.Function && (found.tuple[3] & MEMBER_FLAGS.DEPRECATED)) {
        const pref = found.tuple[7] ? ` Use ${found.tuple[7]} instead.` : '';
        report(
          match.index,
          'deprecated',
          `${receiver}:${methodName}(): ${found.owner}.${methodName} is deprecated.${pref}`,
          'warning'
        );
      }
    }
  }

  // 6. Dot-vs-colon and Event-called checks: recv.Member(
  const dotCallRe = /(?<![A-Za-z0-9_.:])([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  while ((match = dotCallRe.exec(code)) !== null) {
    const before = code.slice(Math.max(0, match.index - 12), match.index);
    if (/\bfunction\s+$/.test(before)) continue;

    const receiver = match[1];
    const memberName = match[2];
    const className = varTypes.get(receiver);
    if (!className) continue;

    const found = helpers.getAllMembers(className).get(memberName);
    if (!found) continue;
    const { tuple, owner } = found;

    if (tuple[0] === MEMBER_KIND.Function) {
      report(
        match.index,
        'dot-vs-colon',
        `${receiver}.${memberName}(): Expected ':' not '.' calling method ${owner}:${memberName}().`
      );
    } else if (tuple[0] === MEMBER_KIND.Event) {
      report(
        match.index,
        'event-called',
        `${receiver}.${memberName}(): ${owner}.${memberName} is an Event — use ${receiver}.${memberName}:Connect(...) instead.`
      );
    } else if (tuple[0] === MEMBER_KIND.Property) {
      report(
        match.index,
        'not-a-function',
        `${receiver}.${memberName}(): ${owner}.${memberName} is a Property, not a function.`
      );
    }
  }

  // 7. Property accesses on typed/inferred receivers: recv.Prop
  const propRe = /(?<![A-Za-z0-9_.:])([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\b(?!\s*\()/g;
  while ((match = propRe.exec(code)) !== null) {
    const receiver = match[1];
    const propName = match[2];
    const className = varTypes.get(receiver);
    if (!className) continue;

    const before = code.slice(Math.max(0, match.index - 12), match.index);
    if (/\bfunction\s+$/.test(before)) continue;

    const isWrite = isWriteAccess(code, match.index + match[0].length);
    checkResolvedProperty(
      match.index,
      `${receiver}.${propName}`,
      className,
      propName,
      isWrite,
      helpers,
      stringLiterals,
      context,
      runSide,
      isParallelAt(match.index),
      checkDeprecated,
      checkModern,
      report
    );
  }

  // 8. Inline 2-hop chains: recv.Prop:Method( and recv.Prop.SubProp
  const chainMethodRe = /(?<![A-Za-z0-9_.:])([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*):([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  while ((match = chainMethodRe.exec(code)) !== null) {
    const [, receiver, propName, methodName] = match;
    const recvClass = varTypes.get(receiver);
    if (!recvClass) continue;
    const propInfo = helpers.getAllMembers(recvClass).get(propName);
    const propType = propInfo?.tuple[5];
    if (!propType || !helpers.classes[propType]) continue;

    const methodOffset = match.index + receiver.length + 1 + propName.length + 1;
    checkResolvedMethod(
      methodOffset,
      `${receiver}.${propName}:${methodName}`,
      propType,
      methodName,
      helpers,
      context,
      runSide,
      isParallelAt(methodOffset),
      report
    );
  }

  const chainPropRe = /(?<![A-Za-z0-9_.:])([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\b(?!\s*\()/g;
  while ((match = chainPropRe.exec(code)) !== null) {
    const [, receiver, propName, subPropName] = match;
    const recvClass = varTypes.get(receiver);
    if (!recvClass) continue;
    const propInfo = helpers.getAllMembers(recvClass).get(propName);
    const propType = propInfo?.tuple[5];
    if (!propType || !helpers.classes[propType]) continue;

    const subOffset = match.index + receiver.length + 1 + propName.length + 1;
    const isWrite = isWriteAccess(code, match.index + match[0].length);
    checkResolvedProperty(
      subOffset,
      `${receiver}.${propName}.${subPropName}`,
      propType,
      subPropName,
      isWrite,
      helpers,
      stringLiterals,
      context,
      runSide,
      isParallelAt(subOffset),
      checkDeprecated,
      checkModern,
      report
    );
  }

  // 9. Modern bare global legacy calls: wait(), spawn(), delay()
  if (checkModern) {
    const bareLegacyRe = /(?<![A-Za-z0-9_.:])(wait|spawn|delay)\s*\(/g;
    while ((match = bareLegacyRe.exec(code)) !== null) {
      const before = code.slice(Math.max(0, match.index - 12), match.index);
      if (/\bfunction\s+$/.test(before)) continue;
      const fnName = match[1];
      report(
        match.index,
        'legacy-api',
        `${fnName}() is legacy — prefer task.${fnName}().`,
        'warning'
      );
    }
  }

  findings.sort((a, b) => a.line - b.line || a.column - b.column);
  return findings;
}

export function collectLuauFiles(targetPath) {
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Path not found: ${targetPath}`);
  }
  const stat = fs.statSync(resolved);
  if (stat.isFile()) {
    return isLuauFile(resolved) ? [resolved] : [];
  }

  const files = [];
  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && isLuauFile(entry.name)) files.push(full);
    }
  };
  walk(resolved);
  files.sort();
  return files;
}

export function isLuauFile(filePath) {
  const lower = filePath.toLowerCase();
  return lower.endsWith('.luau') || lower.endsWith('.lua');
}

export function checkPaths(targets, index, options = {}) {
  const helpers = createIndexHelpers(index);
  const findings = [];
  let checkedFiles = 0;

  for (const target of targets) {
    const files = collectLuauFiles(target);
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      const rel = path.relative(process.cwd(), file) || file;
      const fileFindings = checkSource(src, rel, index, { ...options, helpers });
      findings.push(...fileFindings);
      checkedFiles++;
    }
  }

  return { checkedFiles, findings };
}
