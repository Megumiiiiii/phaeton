import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HermesGatewayClient, type HermesConnectionConfig } from './hermesClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.resolve(process.cwd(), '.phaeton-config.json');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const hermes = new HermesGatewayClient();

// Restore saved gateway config if present
if (fs.existsSync(CONFIG_PATH)) {
  try {
    const saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as HermesConnectionConfig;
    if (saved.baseUrl) hermes.setConfig(saved);
  } catch {
    // ignore corrupt config
  }
}

function saveConfig(cfg: HermesConnectionConfig) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

// --- Hermes Gateway API ---
app.get('/api/hermes/status', async (_req, res) => {
  const status = await hermes.getStatus();
  res.json(status);
});

app.post('/api/hermes/connect', async (req, res) => {
  const { baseUrl, authMode = 'token', token, username, password } = req.body || {};
  if (!baseUrl || typeof baseUrl !== 'string') {
    res.status(400).json({ error: 'Gateway URL wajib diisi.' });
    return;
  }
  const cfg: HermesConnectionConfig = { baseUrl, authMode, token, username, password };
  hermes.setConfig(cfg);
  const status = await hermes.getStatus();
  if (status.connected) {
    saveConfig(cfg);
  }
  res.json(status);
});

app.post('/api/hermes/profile/switch', async (req, res) => {
  const { name } = req.body || {};
  if (!name || typeof name !== 'string') {
    res.status(400).json({ error: 'Nama profile wajib diisi.' });
    return;
  }
  try {
    const status = await hermes.switchProfile(name);
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/hermes/avatar', async (req, res) => {
  const src = typeof req.query.src === 'string' ? req.query.src : '';
  if (!src) {
    res.status(400).end();
    return;
  }
  try {
    const { buffer, contentType } = await hermes.fetchAvatar(src);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(buffer);
  } catch {
    res.status(404).end();
  }
});

app.post('/api/hermes/prompt', async (req, res) => {
  const { prompt, profile } = req.body || {};
  if (!prompt || typeof prompt !== 'string') {
    res.status(400).json({ error: 'Prompt wajib diisi.' });
    return;
  }
  try {
    const reply = await hermes.sendPrompt(prompt, typeof profile === 'string' ? profile : undefined);
    res.json({ reply });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// --- MCP Streamable HTTP Endpoint (for Muse.ai Connector & Antigravity) ---
const MCP_TOOLS = [
  {
    name: 'hermes_list_profiles',
    description: 'List all available Hermes Agent profiles on the connected VPS gateway, including active profile, agent name, and model.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'hermes_switch_profile',
    description: 'Switch the active Hermes Agent profile on the VPS gateway.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Profile name to switch to' } },
      required: ['name']
    }
  },
  {
    name: 'hermes_ask',
    description: 'Send a prompt or task to a specific Hermes Agent profile on the VPS gateway and return its response.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Instruction or task for Hermes' },
        profile: { type: 'string', description: 'Optional Hermes profile name' }
      },
      required: ['prompt']
    }
  }
];

app.post('/mcp', async (req, res) => {
  const { id, method, params } = req.body || {};
  try {
    if (method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          serverInfo: { name: 'phaeton-mcp', version: '0.1.0' },
          capabilities: { tools: {} }
        }
      });
      return;
    }

    if (method === 'tools/list') {
      res.json({ jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } });
      return;
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const args = params?.arguments || {};

      if (toolName === 'hermes_list_profiles') {
        const status = await hermes.getStatus();
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(status, null, 2) }] }
        });
        return;
      }

      if (toolName === 'hermes_switch_profile') {
        const status = await hermes.switchProfile(String(args.name || ''));
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify({ activeProfile: status.activeProfile, agentName: status.agentName }) }] }
        });
        return;
      }

      if (toolName === 'hermes_ask') {
        const reply = await hermes.sendPrompt(String(args.prompt || ''), args.profile ? String(args.profile) : undefined);
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: reply }] }
        });
        return;
      }

      res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${toolName}` } });
      return;
    }

    res.json({ jsonrpc: '2.0', id, result: {} });
  } catch (err) {
    res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32000, message: err instanceof Error ? err.message : String(err) }
    });
  }
});

// Serve built frontend in production
const webDist = path.resolve(__dirname, '../web');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 4178);
app.listen(PORT, '127.0.0.1', () => {
  console.log(`Phaeton backend listening on http://127.0.0.1:${PORT} (MCP: /mcp)`);
});
