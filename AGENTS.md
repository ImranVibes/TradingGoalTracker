# Agent Instructions

## MCP / Integration Credentials

Live credentials for this project's infrastructure are stored **outside the repo** in
`C:/Users/Unknown/.gemini/config/mcp_config.json` (under `mcpServers`).

**Never copy secrets into this repo, AGENTS.md, logs, or chat output.** Read the config
file at task time when you need a token, and do not echo the token back.

| Server | Transport | Endpoint / key facts | Status |
| --- | --- | --- | --- |
| `coolify` | stdio (`npx @masonator/coolify-mcp`) | Base URL `https://coolify.crazyautomation.cloud`, API `/api/v1/*`, token + token file in env | Verified: API v4.7.10, 19 projects |
| `n8n-mcp` | remote HTTP | `https://n8n.crazyautomation.cloud/mcp-server/http`, `Authorization: Bearer ...` | Verified: MCP 1.1.0, 34 tools |
| `google-search-console` | stdio (`npx @aminforou/mcp-gsc`) | Service account key `C:/Users/Unknown/.gemini/gsc-key.json`, `GSC_SKIP_OAUTH=true` | Verified: 2 properties (`vibetools.digital`, `boihub.xyz`) |
| `cloudflare-mcp` | stdio (`npx @cloudflare/mcp-server-cloudflare`) | Account `73a3921b87ecf30d64739af19b4cdb06`, API token in env | Verified: token active. **Disabled in config** |

### How to use them

- If the tools are not loaded in the current session, call the underlying API directly
  (`node` + `fetch`, or PowerShell `Invoke-RestMethod`) using the values from the config
  file. All four were confirmed working this way.
- For a remote MCP server, POST JSON-RPC `initialize` / `tools/list` with the configured
  `Authorization` header and `Accept: application/json, text/event-stream`.
- To load them as first-class tools, add them in the host app's MCP settings;
  a project-local `.mcp.json` is not read by every host.

## Deployment

- `deploy_to_coolify.py` deploys this app to the Coolify VPS. It reads Coolify settings
  from `.env` (`COOLIFY_BASE_URL`) and the token file. Do not hardcode the token.
- **Note:** `.env` is currently tracked by git, and `.gitignore` only ignores
  `.env*.local`. Run `git rm --cached .env` and add `.env` to `.gitignore` before adding
  real secrets to it.