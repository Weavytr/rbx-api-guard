#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPaths, checkSource, isLuauFile } from '../src/checker.mjs';
import { getIndexPath, loadCachedIndex, syncApiIndex } from '../src/dump.mjs';
import {
  formatHookResponse,
  parseHookEvent,
  writeAgentsMd,
  writeClaudeHook,
  writeClineHook,
  writeCodexHook,
  writeCopilotHook,
  writeCursorHook,
  writeGeminiHook,
  writeWindsurfHook,
} from '../src/hooks.mjs';
import { lookupApi } from '../src/lookup.mjs';

const CLI_PATH = fileURLToPath(import.meta.url);

function printHelp() {
  console.log(`rbx-api-guard — Fast Roblox API, security, thread-safety & Studio MCP hook for AI agents

Usage:
  rbx-api-guard sync                      Fetch & cache live Roblox Full-API-Dump.json (v2)
  rbx-api-guard check [paths...]          Check .luau/.lua files (default: .)
  rbx-api-guard lookup <query>            Offline API oracle (Class, Class.Member, Enum.Name[.Item])
  rbx-api-guard hook                      Validate file edit or Studio MCP call from stdin JSON
  rbx-api-guard init [targets]            Write hook configs (default: --claude)
  rbx-api-guard status                    Show cached API dump version and path

Check / Hook Options:
  --json                                  Emit JSON output (check, lookup)
  --context <auto|game|plugin|roblox>     Security context (default: auto)
  --side <auto|server|client|shared>      Run boundary context (default: auto)
  --agent <auto|claude|cursor|windsurf|gemini|codex|copilot|cline>
                                          Hook payload/response format (default: auto)
  --deprecated                            Include deprecation warnings
  --modern                                Include legacy-to-modern Luau hints
  --all                                   List inherited members (lookup) / write all configs (init)
  --offline                               Do not auto-sync when cache is missing

Init Targets:
  --claude  --cursor  --both  --windsurf  --gemini  --codex  --copilot  --cline  --agents-md  --all  --local`);
}

function parseArgs(argv) {
  const flags = {
    json: false,
    deprecated: false,
    modern: false,
    offline: false,
    claude: false,
    cursor: false,
    both: false,
    windsurf: false,
    gemini: false,
    codex: false,
    copilot: false,
    cline: false,
    agentsMd: false,
    all: false,
    local: false,
    context: 'auto',
    side: 'auto',
    agent: 'auto',
  };
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') flags.json = true;
    else if (arg === '--deprecated') flags.deprecated = true;
    else if (arg === '--modern') flags.modern = true;
    else if (arg === '--offline') flags.offline = true;
    else if (arg === '--claude') flags.claude = true;
    else if (arg === '--cursor') flags.cursor = true;
    else if (arg === '--both') flags.both = true;
    else if (arg === '--windsurf') flags.windsurf = true;
    else if (arg === '--gemini') flags.gemini = true;
    else if (arg === '--codex') flags.codex = true;
    else if (arg === '--copilot') flags.copilot = true;
    else if (arg === '--cline') flags.cline = true;
    else if (arg === '--agents-md') flags.agentsMd = true;
    else if (arg === '--all') flags.all = true;
    else if (arg === '--local') flags.local = true;
    else if (arg === '--context' && argv[i + 1]) flags.context = argv[++i];
    else if (arg.startsWith('--context=')) flags.context = arg.slice('--context='.length);
    else if (arg === '--side' && argv[i + 1]) flags.side = argv[++i];
    else if (arg.startsWith('--side=')) flags.side = arg.slice('--side='.length);
    else if (arg === '--agent' && argv[i + 1]) flags.agent = argv[++i];
    else if (arg.startsWith('--agent=')) flags.agent = arg.slice('--agent='.length);
    else if (arg === '-h' || arg === '--help') flags.help = true;
    else positional.push(arg);
  }

  return { flags, positional };
}

async function ensureIndex(offline) {
  const index = loadCachedIndex();
  if (index) return index;
  if (offline) {
    throw new Error(`No cached Roblox API v2 index at ${getIndexPath()}. Run: rbx-api-guard sync`);
  }
  const { index: synced } = await syncApiIndex();
  return synced;
}

function formatFinding(f) {
  return `${f.file}:${f.line}:${f.column}: [${f.severity}] ${f.message}`;
}

async function readStdin() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function emitHookResponse(res) {
  if (res.stdout) process.stdout.write(`${res.stdout}\n`);
  if (res.stderr) process.stderr.write(`${res.stderr}\n`);
  if (res.exitCode) process.exitCode = res.exitCode;
}

async function main() {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];

  if (flags.help || !cmd || cmd === 'help') {
    printHelp();
    return;
  }

  if (cmd === 'sync') {
    const start = performance.now();
    const { index, indexPath } = await syncApiIndex();
    const ms = Math.round(performance.now() - start);
    const classCount = Object.keys(index.classes).length;
    const enumCount = Object.keys(index.enums).length;
    console.log(`Synced Roblox API ${index.version} (schema v${index.schemaVersion}, ${classCount} classes, ${enumCount} enums) in ${ms}ms -> ${indexPath}`);
    return;
  }

  if (cmd === 'status') {
    const indexPath = getIndexPath();
    const index = loadCachedIndex();
    if (!index) {
      console.log(`No v2 cache found at ${indexPath}. Run: rbx-api-guard sync`);
      process.exitCode = 1;
      return;
    }
    const sizeKb = Math.round(fs.statSync(indexPath).size / 1024);
    console.log(JSON.stringify({
      schemaVersion: index.schemaVersion,
      version: index.version,
      clientVersionUpload: index.clientVersionUpload,
      fetchedAt: index.fetchedAt,
      classes: Object.keys(index.classes).length,
      enums: Object.keys(index.enums).length,
      cachePath: indexPath,
      cacheSizeKb: sizeKb,
    }, null, 2));
    return;
  }

  if (cmd === 'lookup') {
    const query = positional[1];
    const index = await ensureIndex(flags.offline);
    const result = lookupApi(query, index, { all: flags.all });
    if (flags.json) {
      console.log(JSON.stringify(result.data, null, 2));
    } else if (result.ok) {
      console.log(result.text);
    } else {
      console.error(result.text);
    }
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'init') {
    const baseCmd = flags.local
      ? `node "${CLI_PATH}" hook`
      : 'npx --yes rbx-api-guard hook';
    const baseCmdParts = flags.local
      ? ['node', CLI_PATH, 'hook']
      : ['npx', '--yes', 'rbx-api-guard', 'hook'];
    const cwd = process.cwd();
    const written = [];

    const anyExplicit =
      flags.all ||
      flags.claude ||
      flags.cursor ||
      flags.both ||
      flags.windsurf ||
      flags.gemini ||
      flags.codex ||
      flags.copilot ||
      flags.cline ||
      flags.agentsMd;

    const wantClaude = flags.all || flags.both || flags.claude || !anyExplicit;
    const wantCursor = flags.all || flags.both || flags.cursor;
    const wantWindsurf = flags.all || flags.windsurf;
    const wantGemini = flags.all || flags.gemini;
    const wantCodex = flags.all || flags.codex;
    const wantCopilot = flags.all || flags.copilot;
    const wantCline = flags.all || flags.cline;
    const wantAgentsMd = flags.all || flags.agentsMd;

    if (wantClaude) written.push(writeClaudeHook(cwd, baseCmd));
    if (wantCursor) written.push(writeCursorHook(cwd, baseCmd));
    if (wantWindsurf) written.push(writeWindsurfHook(cwd, baseCmdParts));
    if (wantGemini) written.push(writeGeminiHook(cwd, baseCmd));
    if (wantCodex) written.push(writeCodexHook(cwd, baseCmd));
    if (wantCopilot) written.push(writeCopilotHook(cwd, baseCmd));
    if (wantCline) written.push(writeClineHook(cwd, baseCmd));
    if (wantAgentsMd) written.push(writeAgentsMd(cwd));

    for (const file of written) console.log(`Configured -> ${path.relative(cwd, file) || file}`);
    return;
  }

  if (cmd === 'hook') {
    const raw = await readStdin();
    const event = parseHookEvent(raw, flags.agent);

    if (event.kind === 'none') {
      emitHookResponse(formatHookResponse(event, []));
      return;
    }

    if (event.kind === 'file' && (!isLuauFile(event.filePath) || !fs.existsSync(event.filePath))) {
      emitHookResponse(formatHookResponse(event, []));
      return;
    }

    const index = await ensureIndex(flags.offline);
    let findings = [];

    if (event.kind === 'code') {
      findings = checkSource(event.code, event.label, index, {
        context: flags.context === 'auto' ? event.context : flags.context,
        side: flags.side === 'auto' ? event.side : flags.side,
        datamodelType: event.datamodelType,
        deprecated: flags.deprecated,
        modern: flags.modern,
      });
    } else if (event.kind === 'edits') {
      for (const snippet of event.edits) {
        const snippetFindings = checkSource(snippet, event.filePath, index, {
          context: flags.context === 'auto' ? event.context : flags.context,
          side: flags.side,
          className: event.className,
          deprecated: flags.deprecated,
          modern: flags.modern,
        });
        findings.push(...snippetFindings);
      }
    } else if (event.kind === 'file') {
      const result = checkPaths([event.filePath], index, {
        context: flags.context,
        side: flags.side,
        deprecated: flags.deprecated,
        modern: flags.modern,
      });
      findings = result.findings;
    }

    const errors = findings.filter((f) => f.severity === 'error');
    emitHookResponse(formatHookResponse(event, errors));
    return;
  }

  if (cmd === 'check') {
    const start = performance.now();
    const targets = positional.slice(1);
    if (targets.length === 0) targets.push('.');

    const index = await ensureIndex(flags.offline);
    const { checkedFiles, findings } = checkPaths(targets, index, {
      context: flags.context,
      side: flags.side,
      deprecated: flags.deprecated,
      modern: flags.modern,
    });
    const elapsedMs = Math.round(performance.now() - start);
    const errors = findings.filter((f) => f.severity === 'error');

    if (flags.json) {
      console.log(JSON.stringify({
        version: index.version,
        checkedFiles,
        elapsedMs,
        errors: errors.length,
        findings,
      }, null, 2));
    } else if (findings.length === 0) {
      console.log(`OK — checked ${checkedFiles} file(s) in ${elapsedMs}ms (Roblox API ${index.version})`);
    } else {
      for (const f of findings) console.error(formatFinding(f));
      console.error(`Found ${errors.length} error(s), ${findings.length - errors.length} warning(s) across ${checkedFiles} file(s) in ${elapsedMs}ms`);
    }

    if (errors.length > 0) process.exitCode = 1;
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`rbx-api-guard error: ${err.message}`);
  process.exitCode = 1;
});
