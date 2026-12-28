import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { checkSource } from '../src/checker.mjs';
import { buildApiIndex } from '../src/dump.mjs';
import { parseHookPayload, writeClaudeHook, writeCursorHook } from '../src/hooks.mjs';

const CLI = path.resolve(import.meta.dirname, '..', 'bin', 'cli.mjs');

function makeFixtureIndex() {
  const classes = [
    {
      Name: 'Instance',
      Superclass: '<<<ROOT>>>',
      Tags: ['NotCreatable'],
      Members: [
        { MemberType: 'Property', Name: 'Name', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Property', Name: 'Parent', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Property', Name: 'ClassName', Security: { Read: 'None', Write: 'None' }, Tags: ['ReadOnly'] },
        { MemberType: 'Property', Name: 'RobloxLocked', Security: { Read: 'PluginSecurity', Write: 'PluginSecurity' } },
        { MemberType: 'Property', Name: 'InternalFlag', Security: { Read: 'RobloxScriptSecurity', Write: 'RobloxScriptSecurity' } },
        { MemberType: 'Property', Name: 'HiddenProp', Security: { Read: 'None', Write: 'None' }, Tags: ['NotScriptable'] },
        { MemberType: 'Function', Name: 'FindFirstChildOfClass', Security: 'None' },
        { MemberType: 'Function', Name: 'GetPropertyChangedSignal', Security: 'None' },
        { MemberType: 'Function', Name: 'IsA', Security: 'None' },
        { MemberType: 'Function', Name: 'Clone', Security: 'None' },
        { MemberType: 'Function', Name: 'WaitForChild', Security: 'None' },
        { MemberType: 'Function', Name: 'Remove', Security: 'None', Tags: ['Deprecated', { PreferredDescriptorName: 'Destroy' }] },
        { MemberType: 'Function', Name: 'Destroy', Security: 'None' },
      ],
    },
    {
      Name: 'BasePart',
      Superclass: 'Instance',
      Tags: ['NotCreatable'],
      Members: [
        { MemberType: 'Property', Name: 'Color', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Property', Name: 'Anchored', Security: { Read: 'None', Write: 'None' } },
      ],
    },
    { Name: 'Part', Superclass: 'BasePart', Members: [] },
    { Name: 'Folder', Superclass: 'Instance', Members: [] },
    {
      Name: 'Humanoid',
      Superclass: 'Instance',
      Members: [
        { MemberType: 'Property', Name: 'WalkSpeed', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Property', Name: 'Health', Security: { Read: 'None', Write: 'None' } },
      ],
    },
    {
      Name: 'DataModel',
      Superclass: 'Instance',
      Tags: ['NotCreatable'],
      Members: [{ MemberType: 'Function', Name: 'GetService', Security: 'None' }],
    },
    {
      Name: 'Workspace',
      Superclass: 'Instance',
      Tags: ['NotCreatable', 'Service'],
      Members: [{ MemberType: 'Function', Name: 'Raycast', Security: 'None' }],
    },
    {
      Name: 'Players',
      Superclass: 'Instance',
      Tags: ['NotCreatable', 'Service'],
      Members: [{ MemberType: 'Function', Name: 'GetPlayers', Security: 'None' }],
    },
    {
      Name: 'ChangeHistoryService',
      Superclass: 'Instance',
      Tags: ['NotCreatable', 'Service'],
      Members: [{ MemberType: 'Function', Name: 'SetWaypoint', Security: 'PluginSecurity' }],
    },
    {
      Name: 'PathfindingService',
      Superclass: 'Instance',
      Tags: ['NotCreatable', 'Service'],
      Members: [],
    },
  ];

  // Pad to satisfy minimum class/enum sanity checks in buildApiIndex
  while (classes.length < 105) {
    classes.push({ Name: `PadClass${classes.length}`, Superclass: 'Instance', Members: [] });
  }

  const enums = [
    {
      Name: 'KeyCode',
      Items: [
        { Name: 'None', LegacyNames: ['Unknown'], Value: 0 },
        { Name: 'Space', Value: 32 },
        { Name: 'Return', Value: 13 },
      ],
    },
    {
      Name: 'Material',
      Items: [
        { Name: 'Plastic', Value: 256 },
        { Name: 'Neon', Value: 288 },
      ],
    },
  ];
  while (enums.length < 55) {
    enums.push({ Name: `PadEnum${enums.length}`, Items: [{ Name: 'A', Value: 0 }] });
  }

  return buildApiIndex({ Classes: classes, Enums: enums, Version: 1 }, { version: 'test-1.0' });
}

const INDEX = makeFixtureIndex();

test('rejects truncated API dumps', () => {
  assert.throws(() => buildApiIndex({ Classes: [], Enums: [] }));
});

test('catches hallucinated classes, NotCreatable, services, and enums with suggestions', () => {
  const src = [
    'local a = Instance.new("Prat")',
    'local b = Instance.new("BasePart")',
    'local c = game:GetService("Playerz")',
    'local d = game:GetService("Part")',
    'local e = Enum.KeyCode.Spcae',
    'local f = Enum.KeyCode.Unknown',
    'local g = Enum.Matrial.Neon',
    'local h = a:IsA("Humaniod")',
  ].join('\n');

  const findings = checkSource(src, 'test.server.luau', INDEX);
  const rules = findings.map((f) => f.rule);

  assert.deepEqual(rules, [
    'unknown-class',
    'not-creatable',
    'unknown-service',
    'not-a-service',
    'unknown-enum-item',
    'unknown-enum',
    'unknown-class',
  ]);
  assert.match(findings[0].message, /Did you mean Part\?/);
  assert.match(findings[2].message, /Did you mean Players\?/);
  assert.match(findings[4].message, /Did you mean Enum\.KeyCode\.Space\?/);
  assert.match(findings[5].message, /Did you mean Enum\.Material\?/);
  assert.match(findings[6].message, /Did you mean Humanoid\?/);
});

test('catches hallucinated methods and properties with inheritance and smart skips', () => {
  const src = [
    'const part = Instance.new("Part")',
    'part.Colour = Color3.new(1, 0, 0)',
    'local sig = part:GetPropertyChangedSignal("Anchored")',
    'local hit = workspace:Raycast(Vector3.zero, Vector3.one)',
    'local hum = part:WaitForChild("Humanoid")',
    'hum:SetSpeed(30)',
    'local folder = Instance.new("Folder")',
    'local child = folder.MyCustomChild',
    'local ref = part:WaitForChild("TagName")',
    'local ok = part.TagName',
    'local ro = part.ClassName',
    'part.ClassName = "Nope"',
    'local bad = part.HiddenProp',
    'local fake = part.FakeProp -- rbx-api-guard: ignore',
  ].join('\n');

  const findings = checkSource(src, 'game.server.luau', INDEX);
  assert.equal(findings.length, 4);
  assert.equal(findings[0].rule, 'unknown-property');
  assert.match(findings[0].message, /Did you mean Color\?/);
  assert.equal(findings[1].rule, 'unknown-method');
  assert.match(findings[1].message, /WalkSpeed \(property, not a method\)/);
  assert.equal(findings[2].rule, 'read-only');
  assert.equal(findings[3].rule, 'not-scriptable');
});

test('enforces security capabilities by script context', () => {
  const src = [
    'local chs = game:GetService("ChangeHistoryService")',
    'chs:SetWaypoint("Snap")',
    'local p = Instance.new("Part")',
    'local locked = p.RobloxLocked',
    'local internal = p.InternalFlag',
  ].join('\n');

  const gameFindings = checkSource(src, 'src/tool.server.luau', INDEX);
  assert.equal(gameFindings.length, 3);
  assert.match(gameFindings[0].message, /PluginSecurity/);
  assert.match(gameFindings[1].message, /PluginSecurity/);
  assert.match(gameFindings[2].message, /RobloxScriptSecurity/);

  const pluginFindings = checkSource(src, 'src/tool.plugin.luau', INDEX);
  assert.equal(pluginFindings.length, 1);
  assert.match(pluginFindings[0].message, /RobloxScriptSecurity/);

  const robloxFindings = checkSource(src, 'src/tool.server.luau', INDEX, { context: 'roblox' });
  assert.equal(robloxFindings.length, 0);
});

test('ignores comments and strings but checks backtick interpolation expressions', () => {
  const src = [
    '-- Instance.new("Ghost")',
    '--[[ Enum.Fake.Item ]]',
    'local s = "Instance.new(\'Ghost\')"',
    'local p = Instance.new("Part")',
    'local msg = `part.Colour {p.Colour}`',
  ].join('\n');

  const findings = checkSource(src, 'interp.luau', INDEX);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 5);
  assert.equal(findings[0].rule, 'unknown-property');
});

test('reports deprecation warnings only when enabled', () => {
  const src = 'local p = Instance.new("Part")\np:Remove()\n';
  assert.equal(checkSource(src, 'old.luau', INDEX).length, 0);
  const warnings = checkSource(src, 'old.luau', INDEX, { deprecated: true });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].severity, 'warning');
  assert.match(warnings[0].message, /Use Destroy instead\./);
});

test('parses Claude Code and Cursor hook payloads', () => {
  assert.equal(parseHookPayload(JSON.stringify({ tool_input: { file_path: 'a.luau' } })), 'a.luau');
  assert.equal(parseHookPayload(JSON.stringify({ file_path: 'b.luau' })), 'b.luau');
  assert.equal(parseHookPayload('not json'), null);
  assert.equal(parseHookPayload(''), null);
});

test('merges hook configs without clobbering existing entries', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-api-guard-'));
  try {
    const claudePath = path.join(tmp, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(claudePath), { recursive: true });
    fs.writeFileSync(claudePath, JSON.stringify({
      hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo ok' }] }] },
    }));

    writeClaudeHook(tmp, 'npx --yes rbx-api-guard hook');
    writeClaudeHook(tmp, 'npx --yes rbx-api-guard hook');
    const savedClaude = JSON.parse(fs.readFileSync(claudePath, 'utf8'));
    assert.equal(savedClaude.hooks.PostToolUse.length, 2);

    const cursorPath = writeCursorHook(tmp, 'npx --yes rbx-api-guard hook');
    writeCursorHook(tmp, 'npx --yes rbx-api-guard hook');
    const savedCursor = JSON.parse(fs.readFileSync(cursorPath, 'utf8'));
    assert.equal(savedCursor.hooks.afterFileEdit.length, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI hook exits 2 on error and 0 on non-luau files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-api-guard-cli-'));
  try {
    fs.writeFileSync(path.join(tmp, 'api-index.json'), JSON.stringify(INDEX));
    const badFile = path.join(tmp, 'bad.server.luau');
    fs.writeFileSync(badFile, 'local p = Instance.new("Prat")\n');

    const env = { ...process.env, RBX_API_GUARD_CACHE: tmp };

    // Non-luau file exits 0 silently
    execFileSync(process.execPath, [CLI, 'hook', '--offline'], {
      input: JSON.stringify({ tool_input: { file_path: path.join(tmp, 'notes.md') } }),
      env,
    });

    // Bad luau file exits 2 with message on stderr
    let caught = null;
    try {
      execFileSync(process.execPath, [CLI, 'hook', '--offline'], {
        input: JSON.stringify({ tool_input: { file_path: badFile } }),
        env,
        stdio: 'pipe',
      });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught, 'Expected hook to fail with exit code 2');
    assert.equal(caught.status, 2);
    assert.match(caught.stderr.toString('utf8'), /Did you mean Part\?/);

    // check --json returns structured output
    let jsonErr = null;
    try {
      execFileSync(process.execPath, [CLI, 'check', '--json', '--offline', badFile], {
        env,
        stdio: 'pipe',
      });
    } catch (err) {
      jsonErr = err;
    }
    assert.equal(jsonErr.status, 1);
    const parsed = JSON.parse(jsonErr.stdout.toString('utf8'));
    assert.equal(parsed.errors, 1);
    assert.equal(parsed.findings[0].rule, 'unknown-class');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
