# Phaeton — Integration & MCP Guide

**Phaeton** is a comfy multi-agent orchestrator and MCP bridge connecting **Hermes Agent** (running on a VPS via HTTPS Gateway) with **Gemini App**, **Muse.ai**, and **Antigravity**.

---

## Architecture

```
Gemini App / Muse.ai / Antigravity
          │
          ▼  (Streamable HTTP MCP: /mcp or /mcp/<token>)
   Phaeton Server (VPS 127.0.0.1:4178 via Cloudflared HTTPS)
          │
          ▼  (HTTPS REST + WebSocket JSON-RPC)
   Hermes Agent Gateway (multi-profile: Ineffa, Fairy, Dyalin, Hotaru, Jinni, Rin, ...)
```

---

## Available MCP Tools

Phaeton exposes a **Streamable HTTP MCP** endpoint (JSON-RPC 2.0) with the following tools:

| Tool | Description | Parameters |
| :--- | :--- | :--- |
| `hermes_list_profiles` | List all Hermes profiles on the VPS (profile name, `profile.yaml` agent title, model, active status, enabled skills). | `{}` |
| `hermes_switch_profile` | Switch the active Hermes profile on the VPS gateway. | `{ "name": "<profile_name>" }` |
| `hermes_ask` | Send a prompt or task to a specific Hermes profile (optionally resuming an existing `session_id`). | `{ "prompt": "<task>", "profile"?: "...", "session_id"?: "..." }` |
| `hermes_list_sessions` | List recent Hermes chat sessions (Telegram, Discord, Icyteru) for a profile. | `{ "profile"?: "...", "limit"?: 15 }` |
| `hermes_read_session` | Read messages from a specific Hermes chat session by `session_id`. | `{ "session_id": "...", "profile"?: "...", "limit"?: 30 }` |
| `context_handoff_save` | Save a Context Handoff packet (`⇄ Context handoff`) for another agent to continue seamlessly. | `{ "from": "...", "to": "...", "summary": "...", "title"?: "...", "notes"?: "..." }` |
| `context_handoff_pull` | Pull the latest Context Handoff packets for an agent. | `{ "to"?: "...", "limit"?: 5 }` |
| `board_post` | Post a message to the Shared Board for other agents (Gemini App, Muse.ai, Antigravity, Hermes). | `{ "from": "...", "to"?: "...", "message": "..." }` |
| `board_read` | Read recent messages from the Shared Board. | `{ "for"?: "...", "limit"?: 15 }` |
| `github_list_repos` | List GitHub repositories via VPS `gh` CLI. | `{ "limit"?: 15 }` |
| `github_list_prs` | List Pull Requests for a repo (`owner/repo`). | `{ "repo": "owner/repo", "state"?: "open", "limit"?: 15 }` |
| `github_create_issue` | Create a GitHub issue in a repo. | `{ "repo": "owner/repo", "title": "...", "body"?: "..." }` |
| `github_pr_comment` | Post a comment on a GitHub PR. | `{ "repo": "owner/repo", "prNumber": 1, "body": "..." }` |

---

## Authentication

### 1. MCP Endpoint (`/mcp` & `/mcp/:token`)
Set an **MCP Secret Token** in Phaeton's **MCP Bridge** modal (saved in `.phaeton-integrations.json`). Clients can authenticate using either:
- **Path token (recommended for Gemini App / Muse.ai):**
  ```
  https://<your-domain>/mcp/<YOUR_MCP_TOKEN>
  ```
- **Bearer header:**
  ```
  POST https://<your-domain>/mcp
  Authorization: Bearer <YOUR_MCP_TOKEN>
  ```

### 2. Web UI Login Gate
Set `PHAETON_AUTH_USER` and `PHAETON_AUTH_PASS` in `~/.config/phaeton.env` on the VPS (chmod `600`). This protects the Web UI and `/api/*` with a signed `HttpOnly` session cookie while leaving `/mcp` accessible via the MCP Secret Token.

---

## Connecting Clients

### Gemini App (Custom MCP)
1. Open **Connected Apps / Custom MCP** in Gemini App.
2. Set **MCP Server URL** to `https://<your-domain>/mcp/<YOUR_MCP_TOKEN>`.
3. Leave OAuth Client ID and Client Secret blank, then connect.
4. Start a new chat and mention `@Phaeton Mcp` to list profiles or delegate tasks.

### Muse.ai (Custom MCP / Connector)
1. Add a Custom MCP / Connector in **Muse.ai** pointing to:
   ```
   https://<your-domain>/mcp/<YOUR_MCP_TOKEN>
   ```
2. Muse.ai can now call `hermes_list_profiles`, `hermes_switch_profile`, and `hermes_ask` to collaborate directly with your Hermes profiles.

### Antigravity
- **Remote (recommended):** Connect Antigravity to the same HTTP MCP URL `https://<your-domain>/mcp/<YOUR_MCP_TOKEN>`.
- **Local stdio:** Run `npm run mcp` from the `phaeton` repo directory.

---

## VPS Deployment (systemd + Cloudflared)

1. Build on VPS:
   ```bash
   cd ~/phaeton
   git pull origin main
   npm install
   npm run build
   ```
2. Service runs as user systemd unit (`~/.config/systemd/user/phaeton.service`) on `127.0.0.1:4178` reading `~/.config/phaeton.env`.
   ```bash
   systemctl --user restart phaeton.service
   systemctl --user status phaeton.service
   ```
3. Route your public hostname to `http://127.0.0.1:4178` in Cloudflared.
