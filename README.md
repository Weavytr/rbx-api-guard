# rbx-api-guard

Catch hallucinated Roblox APIs, security/capability errors, client/server boundary bugs, dot-vs-colon mistakes, and parallel Luau `ThreadSafety` issues — on local `.luau` edits **and** live Roblox Studio MCP calls (`execute_luau`, `multi_edit`, `run_code`).

Zero dependencies. Caches the live official Roblox `Full-API-Dump.json` locally (`schema v2` with return types, value types, parameters, and `ThreadSafety`).

## What It Catches

- **Hallucinated APIs + suggestions:** `Instance.new("Prat")` → `Did you mean Part?`, `hum:SetSpeed(30)` → `Did you mean WalkSpeed (property, not a method)?`, `part.Colour` → `Did you mean Color?`, `Enum.KeyCode.Spcae` → `Did you mean Enum.KeyCode.Space?`
- **Security & capabilities:** `ChangeHistoryService:SetWaypoint()` / `part.RobloxLocked` → `requires PluginSecurity` (allowed automatically in `*.plugin.luau` and Studio MCP `Edit` mode)
- **Client / Server boundary traps:** `Players.LocalPlayer`, `UserInputService`, `RunService.RenderStepped` on server; `ServerStorage`, `ServerScriptService`, `DataStoreService`, `MemoryStoreService`, `MessagingService` on client
- **Dot-vs-colon & Event calls:** `part.Destroy()` → `Expected ':' not '.'`, `part.Touched()` → `use part.Touched:Connect(...)`
- **Property & return-type chaining:** Infers `workspace.CurrentCamera`, `Players.LocalPlayer`, `TweenService:Create(...)`, `player.Character`, plus inline 2-hop chains (`workspace.CurrentCamera.FieldOfView`)
- **Parallel Luau `ThreadSafety`:** Flags `Unsafe` reads/calls and non-`Safe` writes after `task.desynchronize()`
- **Rules & flags:** `NotCreatable`, `ReadOnly` writes, `NotScriptable`, `--deprecated` (`PreferredDescriptorName`), `--modern` (`wait()`/`spawn()`/`delay()` → `task.*`, `RenderStepped`/`Stepped`/`Heartbeat` → `PreRender`/`PreSimulation`/`PostSimulation`, `Humanoid:LoadAnimation` → `Animator:LoadAnimation`)
- **Offline API oracle:** `rbx-api-guard lookup TweenService.Create` / `Enum.KeyCode.Space`

Supports legacy enum aliases (`Enum.KeyCode.Unknown`), skips container child indexing (`folder.MyChild`, `StarterGui.HUD`), skips names referenced as string literals in the same file, ignores comments/strings (checks backtick `{expr}` interpolations), and respects `-- rbx-api-guard: ignore`.

## Quick Start

```bash
# Cache the live Roblox API dump (also auto-runs on first check)
npx rbx-api-guard sync

# Check a folder or file (add --modern or --deprecated for extra hints)
npx rbx-api-guard check src/

# Instant offline API lookup
npx rbx-api-guard lookup TweenService.Create
npx rbx-api-guard lookup Enum.KeyCode

# Configure every supported AI agent at once
npx rbx-api-guard init --all
```

## Supported AI Agents

| Agent | Flag | Config Written | File Edits | Studio MCP Pre-Hook |
| :--- | :--- | :--- | :---: | :---: |
| **Claude Code** | `--claude` (default) | `.claude/settings.json` | `PostToolUse` | `PreToolUse` |
| **Cursor** | `--cursor` | `.cursor/hooks.json` | `afterFileEdit` | `beforeMCPExecution` |
| **Windsurf** | `--windsurf` | `.windsurf/hooks.json` | `post_write_code` | `pre_mcp_tool_use` |
| **Gemini CLI** | `--gemini` | `.gemini/settings.json` | `AfterTool` | `BeforeTool` |
| **OpenAI Codex CLI** | `--codex` | `.codex/hooks.json` | `PostToolUse` | `PreToolUse` |
| **GitHub Copilot CLI** | `--copilot` | `.github/hooks/rbx-api-guard.json` | `postToolUse` | `preToolUse` |
| **Cline** | `--cline` | `.clinerules/hooks/rbx-api-guard.json` | `PostToolUse` | `PreToolUse` |
| **Universal (`AGENTS.md`)** | `--agents-md` | `AGENTS.md` | Guidance | Guidance |

Pass `--local` with `init` to point hooks directly to a local clone (`node "<path>/bin/cli.mjs" hook`) instead of `npx`.

## Commands

| Command | Description |
| :--- | :--- |
| `sync` | Fetches the live official `Full-API-Dump.json` (`setup.rbxcdn.com`, tracker mirror fallback) and caches the v2 index |
| `check [paths...]` | Checks `.luau` / `.lua` files (`--json`, `--context auto\|game\|plugin\|roblox`, `--side auto\|server\|client\|shared`, `--deprecated`, `--modern`, `--offline`) |
| `lookup <query>` | Prints signature, security, `ThreadSafety`, and flags for a `Class`, `Class.Member`, or `Enum.Name[.Item]` (`--all`, `--json`, `--offline`) |
| `hook` | Validates local file edits or Studio MCP `execute_luau`/`run_code`/`multi_edit` calls from stdin JSON (`--agent <name>`) |
| `init` | Merges hooks non-destructively into agent config files (`--claude`, `--cursor`, `--both`, `--windsurf`, `--gemini`, `--codex`, `--copilot`, `--cline`, `--agents-md`, `--all`, `--local`) |
| `status` | Prints cached API schema version, Roblox version, class/enum counts, path, and size |

## Development

```bash
npm test
npm run sync
npm run check -- path/to/src
```

## Limitations

Static lexical/regex inference — it checks variables whose Roblox class is visible in the same file (or edited hunk for `multi_edit` diffs). For full cross-module type checking, pair it with `luau-lsp` and Studio playtests.

## License

MIT
