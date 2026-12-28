import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { checkSource } from '../src/checker.mjs';
import { buildApiIndex } from '../src/dump.mjs';
import {
  formatHookResponse,
  parseHookEvent,
  parseHookPayload,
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

const CLI = path.resolve(import.meta.dirname, '..', 'bin', 'cli.mjs');

function makeFixtureIndex() {
  const classes = [
    {
      Name: 'Instance',
      Superclass: '<<<ROOT>>>',
      Tags: ['NotCreatable'],
      Members: [
        { MemberType: 'Property', Name: 'Name', ValueType: { Name: 'string' }, ThreadSafety: 'ReadSafe', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Property', Name: 'Parent', ValueType: { Name: 'Instance' }, ThreadSafety: 'Unsafe', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Property', Name: 'ClassName', ValueType: { Name: 'string' }, ThreadSafety: 'ReadSafe', Security: { Read: 'None', Write: 'None' }, Tags: ['ReadOnly'] },
        { MemberType: 'Property', Name: 'RobloxLocked', ValueType: { Name: 'bool' }, ThreadSafety: 'ReadSafe', Security: { Read: 'PluginSecurity', Write: 'PluginSecurity' } },
        { MemberType: 'Property', Name: 'InternalFlag', ValueType: { Name: 'bool' }, ThreadSafety: 'ReadSafe', Security: { Read: 'RobloxScriptSecurity', Write: 'RobloxScriptSecurity' } },
        { MemberType: 'Property', Name: 'HiddenProp', ValueType: { Name: 'bool' }, ThreadSafety: 'Unsafe', Security: { Read: 'None', Write: 'None' }, Tags: ['NotScriptable'] },
        { MemberType: 'Function', Name: 'FindFirstChildOfClass', ReturnType: { Name: 'Instance' }, ThreadSafety: 'Safe', Security: 'None' },
        { MemberType: 'Function', Name: 'GetPropertyChangedSignal', ReturnType: { Name: 'RBXScriptSignal' }, ThreadSafety: 'Unsafe', Security: 'None' },
        { MemberType: 'Function', Name: 'IsA', ReturnType: { Name: 'bool' }, ThreadSafety: 'Safe', Security: 'None' },
        { MemberType: 'Function', Name: 'Clone', ReturnType: { Name: 'Instance' }, ThreadSafety: 'Unsafe', Security: 'None' },
        { MemberType: 'Function', Name: 'WaitForChild', ReturnType: { Name: 'Instance' }, ThreadSafety: 'Unsafe', Security: 'None' },
        { MemberType: 'Function', Name: 'Remove', ReturnType: { Name: 'null' }, ThreadSafety: 'Unsafe', Security: 'None', Tags: ['Deprecated', { PreferredDescriptorName: 'Destroy' }] },
        { MemberType: 'Function', Name: 'Destroy', ReturnType: { Name: 'null' }, ThreadSafety: 'Unsafe', Security: 'None' },
      ],
    },
    {
      Name: 'BasePart',
      Superclass: 'Instance',
      Tags: ['NotCreatable'],
      Members: [
        { MemberType: 'Property', Name: 'Color', ValueType: { Name: 'Color3' }, ThreadSafety: 'ReadSafe', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Property', Name: 'Anchored', ValueType: { Name: 'bool' }, ThreadSafety: 'ReadSafe', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Event', Name: 'Touched', Parameters: [{ Name: 'otherPart', Type: { Name: 'BasePart' } }], ThreadSafety: 'Unsafe', Security: 'None' },
      ],
    },
    { Name: 'Part', Superclass: 'BasePart', Members: [] },
    { Name: 'Folder', Superclass: 'Instance', Members: [] },
    { Name: 'Model', Superclass: 'Instance', Members: [] },
    { Name: 'Animator', Superclass: 'Instance', Members: [{ MemberType: 'Function', Name: 'LoadAnimation', ReturnType: { Name: 'AnimationTrack' }, ThreadSafety: 'Unsafe', Security: 'None' }] },
    { Name: 'Camera', Superclass: 'Instance', Members: [{ MemberType: 'Property', Name: 'FieldOfView', ValueType: { Name: 'float' }, ThreadSafety: 'ReadSafe', Security: { Read: 'None', Write: 'None' } }] },
    { Name: 'Tween', Superclass: 'Instance', Members: [{ MemberType: 'Function', Name: 'Play', ReturnType: { Name: 'null' }, ThreadSafety: 'Unsafe', Security: 'None' }] },
    {
      Name: 'TweenService',
      Superclass: 'Instance',
      Tags: ['NotCreatable', 'Service'],
      Members: [
        {
          MemberType: 'Function',
          Name: 'Create',
          Parameters: [
            { Name: 'instance', Type: { Name: 'Instance' } },
            { Name: 'tweenInfo', Type: { Name: 'TweenInfo' } },
            { Name: 'propertyTable', Type: { Name: 'Dictionary' } },
          ],
          ReturnType: { Name: 'Tween' },
          ThreadSafety: 'Unsafe',
          Security: 'None',
        },
      ],
    },
    {
      Name: 'Humanoid',
      Superclass: 'Instance',
      Members: [
        { MemberType: 'Property', Name: 'WalkSpeed', ValueType: { Name: 'float' }, ThreadSafety: 'ReadSafe', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Property', Name: 'Health', ValueType: { Name: 'float' }, ThreadSafety: 'ReadSafe', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Function', Name: 'LoadAnimation', ReturnType: { Name: 'AnimationTrack' }, ThreadSafety: 'Unsafe', Security: 'None', Tags: ['Deprecated'] },
      ],
    },
    {
      Name: 'DataModel',
      Superclass: 'Instance',
      Tags: ['NotCreatable'],
      Members: [{ MemberType: 'Function', Name: 'GetService', ReturnType: { Name: 'Instance' }, ThreadSafety: 'ReadSafe', Security: 'None' }],
    },
    {
      Name: 'Workspace',
      Superclass: 'Instance',
      Tags: ['NotCreatable', 'Service'],
      Members: [
        { MemberType: 'Property', Name: 'CurrentCamera', ValueType: { Name: 'Camera' }, ThreadSafety: 'ReadSafe', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Function', Name: 'Raycast', ReturnType: { Name: 'RaycastResult' }, ThreadSafety: 'Safe', Security: 'None' },
      ],
    },
    {
      Name: 'Player',
      Superclass: 'Instance',
      Tags: ['NotCreatable'],
      Members: [
        { MemberType: 'Property', Name: 'Character', ValueType: { Name: 'Model' }, ThreadSafety: 'ReadSafe', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Function', Name: 'Kick', ReturnType: { Name: 'null' }, ThreadSafety: 'Unsafe', Security: 'None' },
      ],
    },
    {
      Name: 'Players',
      Superclass: 'Instance',
      Tags: ['NotCreatable', 'Service'],
      Members: [
        { MemberType: 'Property', Name: 'LocalPlayer', ValueType: { Name: 'Player' }, ThreadSafety: 'ReadSafe', Security: { Read: 'None', Write: 'None' } },
        { MemberType: 'Function', Name: 'GetPlayers', ReturnType: { Name: 'Array' }, ThreadSafety: 'ReadSafe', Security: 'None' },
      ],
    },
    {
      Name: 'RunService',
      Superclass: 'Instance',
      Tags: ['NotCreatable', 'Service'],
      Members: [
        { MemberType: 'Event', Name: 'RenderStepped', ThreadSafety: 'Unsafe', Security: 'None' },
        { MemberType: 'Event', Name: 'PreRender', ThreadSafety: 'Unsafe', Security: 'None' },
        { MemberType: 'Event', Name: 'Stepped', ThreadSafety: 'Unsafe', Security: 'None' },
        { MemberType: 'Event', Name: 'Heartbeat', ThreadSafety: 'Unsafe', Security: 'None' },
        { MemberType: 'Function', Name: 'BindToRenderStep', ReturnType: { Name: 'null' }, ThreadSafety: 'Unsafe', Security: 'None' },
      ],
    },
    { Name: 'UserInputService', Superclass: 'Instance', Tags: ['NotCreatable', 'Service'], Members: [] },
    { Name: 'ServerStorage', Superclass: 'Instance', Tags: ['NotCreatable', 'Service'], Members: [] },
    { Name: 'DataStoreService', Superclass: 'Instance', Tags: ['NotCreatable', 'Service'], Members: [] },
    {
      Name: 'ChangeHistoryService',
      Superclass: 'Instance',
      Tags: ['NotCreatable', 'Service'],
      Members: [{ MemberType: 'Function', Name: 'SetWaypoint', ReturnType: { Name: 'null' }, ThreadSafety: 'Unsafe', Security: 'PluginSecurity' }],
    },
    { Name: 'PathfindingService', Superclass: 'Instance', Tags: ['NotCreatable', 'Service'], Members: [] },
  ];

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

  return buildApiIndex({ Classes: classes, Enums: enums, Version: 2 }, { version: 'test-2.0' });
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

test('enforces client/server boundary traps', () => {
  const serverSrc = [
    'local uis = game:GetService("UserInputService")',
    'local Players = game:GetService("Players")',
    'local lp = Players.LocalPlayer',
    'local rs = game:GetService("RunService")',
    'local conn = rs.RenderStepped:Connect(function() end)',
    'rs:BindToRenderStep("x", 1, function() end)',
  ].join('\n');
  const serverFindings = checkSource(serverSrc, 'src/main.server.luau', INDEX);
  assert.deepEqual(serverFindings.map((f) => f.rule), ['wrong-side', 'wrong-side', 'wrong-side', 'wrong-side']);

  const clientSrc = [
    'local ss = game:GetService("ServerStorage")',
    'local dss = game:GetService("DataStoreService")',
  ].join('\n');
  const clientFindings = checkSource(clientSrc, 'src/hud.client.luau', INDEX);
  assert.deepEqual(clientFindings.map((f) => f.rule), ['wrong-side', 'wrong-side']);
});

test('catches dot-vs-colon and event-called mistakes', () => {
  const src = [
    'local part = Instance.new("Part")',
    'part.Destroy()',
    'part.Touched()',
    'part.Color()',
  ].join('\n');
  const findings = checkSource(src, 'mistakes.luau', INDEX);
  assert.deepEqual(findings.map((f) => f.rule), ['dot-vs-colon', 'event-called', 'not-a-function']);
  assert.match(findings[0].message, /Expected ':' not '\.'/);
  assert.match(findings[1].message, /:Connect\(/);
});

test('infers chained property/return types and checks inline 2-hop chains', () => {
  const src = [
    'local cam = workspace.CurrentCamera',
    'cam.FieldOfVue = 70',
    'local ts = game:GetService("TweenService")',
    'local tw = ts:Create(cam, nil, {})',
    'tw:Paly()',
    'workspace.CurrentCamera.FieldOfVue = 90',
    'local Players = game:GetService("Players")',
    'Players.LocalPlayer:Kik()',
  ].join('\n');
  const findings = checkSource(src, 'chain.client.luau', INDEX);
  assert.equal(findings.length, 4);
  assert.match(findings[0].message, /FieldOfView/);
  assert.match(findings[1].message, /Play/);
  assert.match(findings[2].message, /FieldOfView/);
  assert.match(findings[3].message, /Kick/);
});

test('catches ThreadSafety violations inside parallel Luau blocks', () => {
  const src = [
    'local part = Instance.new("Part")',
    'local hit = workspace:Raycast(Vector3.zero, Vector3.one)',
    'task.desynchronize()',
    'local c = part.Color',
    'part.Color = Color3.new()',
    'part:Destroy()',
    'local hit2 = workspace:Raycast(Vector3.zero, Vector3.one)',
    'task.synchronize()',
    'part:Destroy()',
  ].join('\n');
  const findings = checkSource(src, 'actor.server.luau', INDEX);
  assert.deepEqual(findings.map((f) => f.line), [5, 6]);
  assert.match(findings[0].message, /ThreadSafety=ReadSafe/);
  assert.match(findings[1].message, /ThreadSafety=Unsafe/);
});

test('reports --modern and --deprecated hints only when enabled', () => {
  const src = [
    'local p = Instance.new("Part")',
    'p:Remove()',
    'wait(1)',
    'local rs = game:GetService("RunService")',
    'local c = rs.Heartbeat',
    'local h = p:WaitForChild("Humanoid")',
    'h:LoadAnimation(nil)',
  ].join('\n');

  assert.equal(checkSource(src, 'old.luau', INDEX).length, 0);

  const dep = checkSource(src, 'old.luau', INDEX, { deprecated: true });
  assert.ok(dep.some((f) => f.rule === 'deprecated' && /Use Destroy instead\./.test(f.message)));

  const mod = checkSource(src, 'old.luau', INDEX, { modern: true });
  assert.ok(mod.some((f) => f.rule === 'legacy-api' && /task\.wait\(\)/.test(f.message)));
  assert.ok(mod.some((f) => f.rule === 'legacy-api' && /PostSimulation/.test(f.message)));
  assert.ok(mod.some((f) => f.rule === 'legacy-api' && /Animator:LoadAnimation/.test(f.message)));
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

test('lookupApi returns signatures, enums, and suggestions', () => {
  const m = lookupApi('TweenService.Create', INDEX);
  assert.equal(m.ok, true);
  assert.match(m.text, /Create\(instance: Instance, tweenInfo: TweenInfo, propertyTable: Dictionary\) -> Tween/);
  assert.match(m.text, /ThreadSafety: Unsafe/);

  const e = lookupApi('Enum.KeyCode.Space', INDEX);
  assert.equal(e.ok, true);

  const miss = lookupApi('Humanoid.WalkSped', INDEX);
  assert.equal(miss.ok, false);
  assert.match(miss.text, /Humanoid\.WalkSpeed/);
});

test('parses Studio MCP and multi-agent hook payloads and formats responses', () => {
  assert.equal(parseHookPayload(JSON.stringify({ tool_input: { file_path: 'a.luau' } })), 'a.luau');
  assert.equal(parseHookPayload(JSON.stringify({ file_path: 'b.luau' })), 'b.luau');
  assert.equal(parseHookPayload('not json'), null);

  const claudeMcp = parseHookEvent(JSON.stringify({
    hook_event_name: 'PreToolUse',
    tool_name: 'mcp__roblox__execute_luau',
    tool_input: { code: 'local p = Instance.new("Prat")', datamodel_type: 'Server' },
  }));
  assert.equal(claudeMcp.agent, 'claude');
  assert.equal(claudeMcp.kind, 'code');
  assert.equal(claudeMcp.side, 'server');
  assert.equal(claudeMcp.context, 'game');

  const multiEdit = parseHookEvent(JSON.stringify({
    hook_event_name: 'PreToolUse',
    tool_name: 'mcp__roblox__multi_edit',
    tool_input: {
      file_path: 'game.ServerScriptService.Main',
      className: 'Script',
      edits: [{ old_string: '', new_string: 'local p = Instance.new("Prat")' }],
    },
  }));
  assert.equal(multiEdit.kind, 'edits');
  assert.equal(multiEdit.edits.length, 1);

  const geminiEv = parseHookEvent(JSON.stringify({
    hook_event_name: 'BeforeTool',
    tool_name: 'execute_luau',
    tool_input: { code: 'print(1)', datamodel_type: 'Edit' },
  }));
  assert.equal(geminiEv.agent, 'gemini');
  assert.equal(geminiEv.context, 'plugin');
  const gemDeny = formatHookResponse(geminiEv, [{ file: 's', line: 1, column: 1, severity: 'error', message: 'bad' }]);
  assert.equal(gemDeny.exitCode, 0);
  assert.equal(JSON.parse(gemDeny.stdout).decision, 'deny');

  const cursorEv = parseHookEvent(JSON.stringify({
    hook_event_name: 'beforeMCPExecution',
    tool_name: 'execute_luau',
    tool_input: { code: 'print(1)' },
  }));
  assert.equal(cursorEv.agent, 'cursor');
  const curAllow = formatHookResponse(cursorEv, []);
  assert.equal(JSON.parse(curAllow.stdout).permission, 'allow');

  const copilotEv = parseHookEvent(JSON.stringify({
    hookEventName: 'preToolUse',
    toolName: 'execute_luau',
    toolArgs: JSON.stringify({ code: 'print(1)' }),
  }));
  assert.equal(copilotEv.agent, 'copilot');
  assert.equal(JSON.parse(formatHookResponse(copilotEv, [{ file: 's', line: 1, column: 1, severity: 'error', message: 'bad' }]).stdout).permissionDecision, 'deny');

  const clineEv = parseHookEvent(JSON.stringify({
    clineVersion: '3.36.0',
    hookName: 'PreToolUse',
    toolName: 'execute_luau',
    toolInput: { code: 'print(1)' },
  }));
  assert.equal(clineEv.agent, 'cline');
  assert.equal(JSON.parse(formatHookResponse(clineEv, [{ file: 's', line: 1, column: 1, severity: 'error', message: 'bad' }]).stdout).cancel, true);

  const windsurfEv = parseHookEvent(JSON.stringify({
    agent_action_name: 'pre_mcp_tool_use',
    tool_info: { tool_name: 'execute_luau', code: 'print(1)' },
  }));
  assert.equal(windsurfEv.agent, 'windsurf');
  assert.equal(windsurfEv.kind, 'code');
});

test('all init config writers merge non-destructively and stay idempotent', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rbx-api-guard-init-'));
  try {
    const claudePath = path.join(tmp, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(claudePath), { recursive: true });
    fs.writeFileSync(claudePath, JSON.stringify({
      hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo ok' }] }] },
    }));

    const cmd = 'npx --yes rbx-api-guard hook';
    const parts = ['npx', '--yes', 'rbx-api-guard', 'hook'];

    writeClaudeHook(tmp, cmd);
    writeClaudeHook(tmp, cmd);
    const savedClaude = JSON.parse(fs.readFileSync(claudePath, 'utf8'));
    assert.equal(savedClaude.hooks.PostToolUse.length, 2);
    assert.equal(savedClaude.hooks.PreToolUse.length, 1);

    const cursorPath = writeCursorHook(tmp, cmd);
    writeCursorHook(tmp, cmd);
    assert.equal(JSON.parse(fs.readFileSync(cursorPath, 'utf8')).hooks.beforeMCPExecution.length, 1);

    const windsurfPath = writeWindsurfHook(tmp, parts);
    writeWindsurfHook(tmp, parts);
    assert.equal(JSON.parse(fs.readFileSync(windsurfPath, 'utf8')).hooks.pre_mcp_tool_use.length, 1);

    const geminiPath = writeGeminiHook(tmp, cmd);
    writeGeminiHook(tmp, cmd);
    assert.equal(JSON.parse(fs.readFileSync(geminiPath, 'utf8')).hooks.BeforeTool.length, 1);

    const codexPath = writeCodexHook(tmp, cmd);
    writeCodexHook(tmp, cmd);
    assert.equal(JSON.parse(fs.readFileSync(codexPath, 'utf8')).hooks.PreToolUse.length, 1);

    const copilotPath = writeCopilotHook(tmp, cmd);
    writeCopilotHook(tmp, cmd);
    assert.equal(JSON.parse(fs.readFileSync(copilotPath, 'utf8')).hooks.preToolUse.length, 1);

    const clinePath = writeClineHook(tmp, cmd);
    writeClineHook(tmp, cmd);
    assert.equal(JSON.parse(fs.readFileSync(clinePath, 'utf8')).hooks.PreToolUse.length, 1);

    const agentsPath = writeAgentsMd(tmp);
    writeAgentsMd(tmp);
    const agentsMd = fs.readFileSync(agentsPath, 'utf8');
    assert.equal(agentsMd.split('## Roblox API Verification (rbx-api-guard)').length - 1, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI hook handles files, Studio MCP execute_luau, and check --json', () => {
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
    assert.equal(caught.status, 2);
    assert.match(caught.stderr.toString('utf8'), /Did you mean Part\?/);

    // Studio MCP execute_luau under Gemini returns JSON deny on stdout with exit 0
    const gemOut = execFileSync(process.execPath, [CLI, 'hook', '--offline', '--agent', 'gemini'], {
      input: JSON.stringify({
        hook_event_name: 'BeforeTool',
        tool_name: 'execute_luau',
        tool_input: {
          datamodel_type: 'Server',
          code: 'local Players = game:GetService("Players")\nlocal lp = Players.LocalPlayer\nlocal p = Instance.new("Part")\np.Destroy()',
        },
      }),
      env,
      encoding: 'utf8',
    });
    const gemJson = JSON.parse(gemOut);
    assert.equal(gemJson.decision, 'deny');
    assert.match(gemJson.reason, /LocalPlayer/);
    assert.match(gemJson.reason, /Expected ':' not '\.'/);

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
