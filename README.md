# rbx-api-guard

Catch hallucinated Roblox APIs and security-capability errors in `.luau` files before they hit Studio.

Zero dependencies. Caches the live official Roblox `Full-API-Dump.json` locally. Built as a fast CLI and `PostToolUse` / `afterFileEdit` hook for **Claude Code** and **Cursor**.

## What It Catches

- `Instance.new("Prat")` → `class does not exist. Did you mean Part?`
- `Instance.new("BasePart")` → `class is NotCreatable.`
- `game:GetService("Playerz")` → `service does not exist. Did you mean Players?`
- `Enum.KeyCode.Spcae` → `enum item does not exist. Did you mean Enum.KeyCode.Space?`
- `hum:SetSpeed(30)` → `Humanoid has no method SetSpeed. Did you mean WalkSpeed (property, not a method)?`
- `part.Colour = ...` → `Part has no property Colour. Did you mean Color?`
- `part.RobloxLocked` / `ChangeHistoryService:SetWaypoint(...)` → `requires PluginSecurity.` (allowed automatically in `*.plugin.luau`)
- `ReadOnly` property writes and `NotScriptable` member access
- Optional `--deprecated` hints using Roblox's `PreferredDescriptorName`

Supports legacy enum aliases (`Enum.KeyCode.Unknown`), skips container child indexing (`folder.MyChild`, `StarterGui.HUD`), skips names referenced as string literals in the same file, ignores comments/strings (while still checking backtick `{expr}` interpolations), and respects `-- rbx-api-guard: ignore`.

## Quick Start

```bash
# Cache the live Roblox API dump (also auto-runs on first check)
npx rbx-api-guard sync

# Check a folder or file
npx rbx-api-guard check src/

# Add Claude Code PostToolUse hook (.claude/settings.json)
npx rbx-api-guard init

# Add Cursor afterFileEdit hook (.cursor/hooks.json)
npx rbx-api-guard init --cursor

# Add both
npx rbx-api-guard init --both
```

## Commands

| Command | Description |
| :--- | :--- |
| `sync` | Fetches the live official `Full-API-Dump.json` (`setup.rbxcdn.com`, tracker mirror fallback) and caches a compact index |
| `check [paths...]` | Checks `.luau` / `.lua` files (`--json`, `--context auto\|game\|plugin\|roblox`, `--deprecated`, `--offline`) |
| `hook` | Reads Claude Code `PostToolUse` / Cursor JSON from stdin, exits `2` with stderr feedback so agents auto-fix |
| `init` | Merges the hook into `.claude/settings.json` and/or `.cursor/hooks.json` (`--cursor`, `--both`, `--local`) |
| `status` | Prints cached API version, class/enum counts, path, and size |

## Development

```bash
npm test
npm run sync
npm run check -- path/to/src
```

## Limitations

Static regex/lexical inference — it only checks variables whose Roblox class is visible in the same file (via `Instance.new`, `GetService`, `FindFirstChildOfClass`, `WaitForChild("Humanoid")`, or Luau type annotations). It is not a replacement for `luau-lsp` or Studio playtesting.

## License

MIT
