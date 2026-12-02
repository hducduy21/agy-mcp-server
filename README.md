# agy-mcp-server

An [MCP](https://modelcontextprotocol.io) server that lets other agents (Claude Code, etc.) drive the Antigravity CLI (`agy`).

## Requirements

- Node.js 18+
- The `agy` CLI installed and logged in (`which agy`)

## Install

```bash
git clone https://github.com/hducduy21/agy-mcp-server.git
cd agy-mcp-server
npm install
```

## Register with Claude Code

For every project (user scope):

```bash
claude mcp add --scope user agy -- node /absolute/path/to/agy-mcp-server/src/index.js
```

Or for the current project only, drop `--scope user`. Verify with `claude mcp list`.

## Tools

| Tool | Description |
| --- | --- |
| `agy_run` | Send a prompt to `agy` in print mode and wait for the result. Returns the response and a `conversation_id` to resume later. Options: `cwd`, `conversation_id`, `continue_last`, `model`, `agent`, `mode`, `effort`, `project`, `add_dirs`, `json_schema`, `sandbox`, `skip_permissions`, `timeout_s`. |
| `agy_usage` | Remaining quota per model group (weekly / 5-hour limits, reset times) and AI credits. Uses no model tokens. |
| `agy_list_conversations` | List saved conversations. |
| `agy_list_models` | List available model IDs. |
| `agy_list_agents` | List available agent names. |

## Configuration

Environment variables (set with `claude mcp add -e KEY=VALUE ...`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `AGY_BIN` | `agy` | Path to the `agy` binary |
| `AGY_TIMEOUT_S` | `600` | Default timeout for `agy_run`, in seconds |
| `AGY_ALLOW_SKIP_PERMISSIONS` | unset | Set to `1` to let callers pass `skip_permissions` (maps to `--dangerously-skip-permissions`). Off by default. |

## Notes

- `agy_run` lets the Antigravity agent edit files in `cwd`. Only enable `AGY_ALLOW_SKIP_PERMISSIONS` if you trust the calling agent.
- Quota is per model group: if a group (e.g. Claude and GPT) is exhausted, choose a model from another group. Check with `agy_usage`.
