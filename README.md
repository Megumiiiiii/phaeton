# Phaeton

Comfy multi-agent orchestrator & MCP bridge for **Hermes Agent** (VPS HTTPS Gateway), **Muse.ai**, and **Antigravity**.

## Features
- **Hermes VPS Gateway (HTTPS)**: Token, Password, or Open auth; auto-detects profiles, agent names, and PFP avatars.
- **Comfy UI**: Paper, Dark, and Sakura themes inspired by Icyteru with a clean T3 Code-style mission & handoff flow.
- **MCP Bridge**:
  - **Streamable HTTP** at `POST /mcp` (for Muse.ai Connector or remote MCP clients)
  - **Stdio** via `npm run mcp` (for Antigravity local MCP integration)
  - Exposed tools: `hermes_list_profiles`, `hermes_switch_profile`, `hermes_ask`

## Run Locally
```bash
npm install
npm run dev
```
Open `http://127.0.0.1:5178`.

## Production Build
```bash
npm run build
npm start
```
