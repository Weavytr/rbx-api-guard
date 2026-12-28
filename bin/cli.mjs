#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPaths, isLuauFile } from '../src/checker.mjs';
import { getIndexPath, loadCachedIndex, syncApiIndex } from '../src/dump.mjs';
import { parseHookPayload, writeClaudeHook, writeCursorHook } from '../src/hooks.mjs';

const CLI_PATH = fileURLToPath(import.meta.url);

function printHelp() {
  console.log(`rbx-api-guard — Fast Roblox API & security capability checker for AI agents

Usage:
  rbx-api-guard sync                  Fetch & cache live Roblox Full-API-Dump.json
  rbx-api-guard check [paths...]      Check .luau/.lua files (default: .)
  rbx-api-guard hook                  Validate edited file from Claude Code / Cursor stdin JSON
  rbx-api-guard init                  Write .claude/settings.json hook (supports --cursor, --both, --local)
  rbx-api-guard status                Show cached API dump version and path

Options:
  --json                              Emit JSON output (check)
  --context <auto|game|plugin|roblox> Security context (default: auto)
  --deprecated                        Include deprecation warnings
  --offline                           Do not auto-sync when cache is missing`);
}

function parseArgs(argv) {
  const flags = {
    json: false,
    deprecated: false,
    offline: false,
    cursor: false,
    both: false,
    local: false,
    context: 'auto',
  };
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') flags.json = true;
    else if (arg === '--deprecated') flags.deprecated = true;
    else if (arg === '--offline') flags.offline = true;
    else if (arg === '--cursor') flags.cursor = true;
    else if (arg === '--both') flags.both = true;
    else if (arg === '--local') flags.local = true;
    else if (arg === '--context' && argv[i + 1]) flags.context = argv[++i];
    else if (arg.startsWith('--context=')) flags.context = arg.slice('--context='.length);
    else if (arg === '-h' || arg === '--help') flags.help = true;
    else positional.push(arg);
  }

  return { flags, positional };
}

async function ensureIndex(offline) {
  let index = loadCachedIndex();
  if (index) return index;
  if (offline) {
    throw new Error(`No cached Roblox API index at ${getIndexPath()}. Run: rbx-api-guard sync`);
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
    console.log(`Synced Roblox API ${index.version} (${classCount} classes, ${enumCount} enums) in ${ms}ms -> ${indexPath}`);
    return;
  }

  if (cmd === 'status') {
    const indexPath = getIndexPath();
    const index = loadCachedIndex();
    if (!index) {
      console.log(`No cache found at ${indexPath}. Run: rbx-api-guard sync`);
      process.exitCode = 1;
      return;
    }
    const sizeKb = Math.round(fs.statSync(indexPath).size / 1024);
    console.log(JSON.stringify({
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

  if (cmd === 'init') {
    const command = flags.local
      ? `node "${CLI_PATH}" hook`
      : 'npx --yes rbx-api-guard hook';
    const cwd = process.cwd();
    const written = [];

    if (flags.both || !flags.cursor) written.push(writeClaudeHook(cwd, command));
    if (flags.both || flags.cursor) written.push(writeCursorHook(cwd, command));

    for (const file of written) console.log(`Configured hook -> ${path.relative(cwd, file) || file}`);
    return;
  }

  if (cmd === 'hook') {
    const raw = await readStdin();
    const filePath = parseHookPayload(raw);
    if (!filePath || !isLuauFile(filePath) || !fs.existsSync(filePath)) return;

    const index = await ensureIndex(flags.offline);
    const { findings } = checkPaths([filePath], index, {
      context: flags.context,
      deprecated: flags.deprecated,
    });
    const errors = findings.filter((f) => f.severity === 'error');
    if (errors.length === 0) return;

    console.error(`rbx-api-guard found ${errors.length} issue(s):`);
    for (const f of errors) console.error(`  ${formatFinding(f)}`);
    process.exitCode = 2;
    return;
  }

  if (cmd === 'check') {
    const start = performance.now();
    const targets = positional.slice(1);
    if (targets.length === 0) targets.push('.');

    const index = await ensureIndex(flags.offline);
    const { checkedFiles, findings } = checkPaths(targets, index, {
      context: flags.context,
      deprecated: flags.deprecated,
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
