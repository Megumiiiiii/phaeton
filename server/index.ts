import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HermesGatewayClient, type HermesConnectionConfig } from './hermesClient.js';
import { askMuse, DEFAULT_INTEGRATIONS, type IntegrationsConfig } from './museClient.js';
import {
  getHubState,
  logAgentActivity,
  postBoardMessage,
  pullContextHandoffs,
  readBoardMessages,
  saveContextHandoff
} from './hubStore.js';
import { commentPr, createIssue, listPrs, listRepos } from './githubBridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.resolve(process.cwd(), '.phaeton-config.json');
const INTEGRATIONS_PATH = path.resolve(process.cwd(), '.phaeton-integrations.json');

const AUTH_USER = process.env.PHAETON_AUTH_USER || '';
const AUTH_PASS = process.env.PHAETON_AUTH_PASS || '';
const AUTH_ENABLED = Boolean(AUTH_USER && AUTH_PASS);
const SESSION_SECRET = process.env.PHAETON_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE = 'phaeton_session';

function signSession(user: string): string {
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(user).digest('hex');
  return `${Buffer.from(user).toString('base64url')}.${sig}`;
}

function verifySession(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k !== SESSION_COOKIE) continue;
    const val = rest.join('=');
    const [b64, sig] = val.split('.');
    if (!b64 || !sig) return null;
    const user = Buffer.from(b64, 'base64url').toString('utf8');
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(user).digest('hex');
    if (sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return user;
    }
  }
  return null;
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

app.get('/api/auth/me', (req, res) => {
  if (!AUTH_ENABLED) {
    res.json({ authRequired: false, authenticated: true });
    return;
  }
  const user = verifySession(req.headers.cookie);
  res.json({ authRequired: true, authenticated: Boolean(user), username: user || undefined });
});

app.post('/api/auth/login', (req, res) => {
  if (!AUTH_ENABLED) {
    res.json({ ok: true });
    return;
  }
  const { username, password } = req.body || {};
  if (username === AUTH_USER && password === AUTH_PASS) {
    const token = signSession(AUTH_USER);
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
    );
    res.json({ ok: true, username: AUTH_USER });
    return;
  }
  res.status(401).json({ error: 'Username atau password salah.' });
});

app.post('/api/auth/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});

// Protect all /api/* routes (except /api/auth/*) when PHAETON_AUTH_USER & PHAETON_AUTH_PASS are set
app.use('/api', (req, res, next) => {
  if (!AUTH_ENABLED || req.path.startsWith('/auth/')) {
    next();
    return;
  }
  if (!verifySession(req.headers.cookie)) {
    res.status(401).json({ error: 'Login diperlukan.' });
    return;
  }
  next();
});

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

let integrations: IntegrationsConfig = structuredClone(DEFAULT_INTEGRATIONS);
if (fs.existsSync(INTEGRATIONS_PATH)) {
  try {
    const saved = JSON.parse(fs.readFileSync(INTEGRATIONS_PATH, 'utf8')) as Partial<IntegrationsConfig>;
    integrations = {
      muse: { ...DEFAULT_INTEGRATIONS.muse, ...(saved.muse || {}) },
      antigravity: { ...DEFAULT_INTEGRATIONS.antigravity, ...(saved.antigravity || {}) },
      mcp: { ...DEFAULT_INTEGRATIONS.mcp, ...(saved.mcp || {}) }
    };
  } catch {
    // ignore corrupt integrations config
  }
}

function saveIntegrations(next: IntegrationsConfig) {
  integrations = next;
  fs.writeFileSync(INTEGRATIONS_PATH, JSON.stringify(next, null, 2), 'utf8');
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

// --- Integrations API (Muse.ai & Antigravity & MCP) ---
app.get('/api/integrations', (_req, res) => {
  res.json({
    muse: {
      mode: integrations.muse.mode,
      apiUrl: integrations.muse.apiUrl,
      model: integrations.muse.model,
      hasApiKey: Boolean(integrations.muse.apiKey)
    },
    antigravity: {
      cliCommand: integrations.antigravity.cliCommand || ''
    },
    mcp: {
      hasBearerToken: Boolean(integrations.mcp.bearerToken),
      httpEndpoint: 'http://127.0.0.1:4178/mcp',
      stdioCommand: 'npm run mcp'
    }
  });
});

app.post('/api/integrations', (req, res) => {
  const body = req.body || {};
  const next: IntegrationsConfig = {
    muse: {
      mode: body.muse?.mode === 'webhook' ? 'webhook' : 'meta-api',
      apiUrl: typeof body.muse?.apiUrl === 'string' ? body.muse.apiUrl : integrations.muse.apiUrl,
      model: typeof body.muse?.model === 'string' ? body.muse.model : integrations.muse.model,
      apiKey: typeof body.muse?.apiKey === 'string' && body.muse.apiKey.length > 0
        ? body.muse.apiKey
        : integrations.muse.apiKey
    },
    antigravity: {
      cliCommand: typeof body.antigravity?.cliCommand === 'string'
        ? body.antigravity.cliCommand
        : integrations.antigravity.cliCommand
    },
    mcp: {
      bearerToken: typeof body.mcp?.bearerToken === 'string' && body.mcp.bearerToken.length > 0
        ? body.mcp.bearerToken
        : integrations.mcp.bearerToken
    }
  };
  saveIntegrations(next);
  res.json({ ok: true });
});

app.post('/api/muse/ask', async (req, res) => {
  const { prompt, context } = req.body || {};
  if (!prompt || typeof prompt !== 'string') {
    res.status(400).json({ error: 'Prompt wajib diisi.' });
    return;
  }
  try {
    const reply = await askMuse(integrations.muse, prompt, typeof context === 'string' ? context : undefined);
    res.json({ reply });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/hub', (_req, res) => {
  res.json(getHubState());
});

app.post('/api/hub/handoff', (req, res) => {
  const { from, to, title, summary, notes } = req.body || {};
  if (!from || !to || !summary) {
    res.status(400).json({ error: 'from, to, dan summary wajib diisi.' });
    return;
  }
  res.json(saveContextHandoff({ from: String(from), to: String(to), title, summary: String(summary), notes }));
});

app.post('/api/hub/board', (req, res) => {
  const { from, to, message } = req.body || {};
  if (!from || !message) {
    res.status(400).json({ error: 'from dan message wajib diisi.' });
    return;
  }
  res.json(postBoardMessage({ from: String(from), to, message: String(message) }));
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
    description: 'Send a prompt or task to a specific Hermes Agent profile on the VPS gateway (optionally continuing an existing session_id) and return its response.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Instruction or task for Hermes' },
        profile: { type: 'string', description: 'Optional Hermes profile name' },
        session_id: { type: 'string', description: 'Optional existing session_id to resume and continue' }
      },
      required: ['prompt']
    }
  },
  {
    name: 'hermes_list_sessions',
    description: 'List recent Hermes chat sessions (including Telegram, Discord, Icyteru) for a profile.',
    inputSchema: {
      type: 'object',
      properties: {
        profile: { type: 'string', description: 'Optional Hermes profile name (e.g. default, jinni, rin)' },
        limit: { type: 'number', description: 'Max sessions to return (default 15, max 50)' }
      }
    }
  },
  {
    name: 'hermes_read_session',
    description: 'Read messages from a specific Hermes chat session by session_id.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Session ID from hermes_list_sessions' },
        profile: { type: 'string', description: 'Optional Hermes profile name' },
        limit: { type: 'number', description: 'Max messages to return (default 30, max 100)' }
      },
      required: ['session_id']
    }
  },
  {
    name: 'context_handoff_save',
    description: 'Save a Context Handoff packet so another agent (Gemini App, Muse.ai, Antigravity, or Hermes) can seamlessly continue the task.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Source agent name (e.g. Gemini App, Muse.ai, Hermes:Ineffa)' },
        to: { type: 'string', description: 'Target agent name (e.g. Muse.ai, Antigravity, Hermes:Rin, or all)' },
        title: { type: 'string', description: 'Short task title' },
        summary: { type: 'string', description: 'Concise context summary & next steps' },
        notes: { type: 'string', description: 'Optional extra details or file paths' }
      },
      required: ['from', 'to', 'summary']
    }
  },
  {
    name: 'context_handoff_pull',
    description: 'Pull the latest Context Handoff packets addressed to this agent (or all recent handoffs).',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Optional target agent filter (e.g. Muse.ai, Gemini App, Antigravity)' },
        limit: { type: 'number', description: 'Max number of handoffs to return (default 5)' }
      }
    }
  },
  {
    name: 'board_post',
    description: 'Post a message to the Phaeton Shared Board so other connected agents (Gemini App, Muse.ai, Antigravity, Hermes) can read it.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Sender agent name' },
        to: { type: 'string', description: 'Optional recipient agent name (or all)' },
        message: { type: 'string', description: 'Message content' }
      },
      required: ['from', 'message']
    }
  },
  {
    name: 'board_read',
    description: 'Read recent messages from the Phaeton Shared Board.',
    inputSchema: {
      type: 'object',
      properties: {
        for: { type: 'string', description: 'Optional recipient filter' },
        limit: { type: 'number', description: 'Max messages to return (default 15)' }
      }
    }
  },
  {
    name: 'github_list_repos',
    description: 'List GitHub repositories accessible via gh CLI on the VPS.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max repos to return (default 15)' }
      }
    }
  },
  {
    name: 'github_list_prs',
    description: 'List Pull Requests for a GitHub repository (owner/repo).',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Repository in owner/repo format (e.g. Megumiiiiii/phaeton)' },
        state: { type: 'string', description: 'open, closed, or all (default open)' },
        limit: { type: 'number', description: 'Max PRs to return (default 15)' }
      },
      required: ['repo']
    }
  },
  {
    name: 'github_create_issue',
    description: 'Create a GitHub issue in a repository (owner/repo).',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Repository in owner/repo format' },
        title: { type: 'string', description: 'Issue title' },
        body: { type: 'string', description: 'Optional issue description / markdown body' }
      },
      required: ['repo', 'title']
    }
  },
  {
    name: 'github_pr_comment',
    description: 'Post a comment on a GitHub Pull Request.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Repository in owner/repo format' },
        prNumber: { type: 'number', description: 'Pull Request number' },
        body: { type: 'string', description: 'Comment text' }
      },
      required: ['repo', 'prNumber', 'body']
    }
  }
];

app.post(['/mcp', '/mcp/:token'], async (req, res) => {
  if (integrations.mcp.bearerToken) {
    const auth = req.headers.authorization || '';
    const pathToken = req.params.token || '';
    const validHeader = auth === `Bearer ${integrations.mcp.bearerToken}`;
    const validPath = pathToken === integrations.mcp.bearerToken;
    if (!validHeader && !validPath) {
      res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } });
      return;
    }
  }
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
        const compact = {
          connected: status.connected,
          activeProfile: status.activeProfile,
          agentName: status.agentName,
          profiles: status.profiles.map((p) => ({
            name: p.name,
            agentName: p.agentName,
            model: p.model,
            isActive: p.isActive,
            enabledSkills: p.enabledSkills
          }))
        };
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(compact, null, 2) }] }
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
        const promptText = String(args.prompt || '');
        const profileName = args.profile ? String(args.profile) : 'default';
        const existingSessionId = args.session_id ? String(args.session_id) : undefined;
        const reply = await hermes.sendPrompt(
          promptText,
          args.profile ? String(args.profile) : undefined,
          existingSessionId
        );
        logAgentActivity({
          source: 'MCP Client',
          profile: profileName,
          prompt: promptText,
          reply
        });
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: reply }] }
        });
        return;
      }

      if (toolName === 'hermes_list_sessions') {
        const sessions = await hermes.listSessions(
          args.profile ? String(args.profile) : undefined,
          typeof args.limit === 'number' ? args.limit : 15
        );
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(sessions, null, 2) }] }
        });
        return;
      }

      if (toolName === 'hermes_read_session') {
        const msgs = await hermes.readSession(
          String(args.session_id || ''),
          args.profile ? String(args.profile) : undefined,
          typeof args.limit === 'number' ? args.limit : 30
        );
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(msgs, null, 2) }] }
        });
        return;
      }

      if (toolName === 'context_handoff_save') {
        const saved = saveContextHandoff({
          from: String(args.from || 'unknown'),
          to: String(args.to || 'all'),
          title: args.title ? String(args.title) : undefined,
          summary: String(args.summary || ''),
          notes: args.notes ? String(args.notes) : undefined
        });
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(saved, null, 2) }] }
        });
        return;
      }

      if (toolName === 'context_handoff_pull') {
        const items = pullContextHandoffs(
          args.to ? String(args.to) : undefined,
          typeof args.limit === 'number' ? args.limit : 5
        );
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(items, null, 2) }] }
        });
        return;
      }

      if (toolName === 'board_post') {
        const post = postBoardMessage({
          from: String(args.from || 'unknown'),
          to: args.to ? String(args.to) : undefined,
          message: String(args.message || '')
        });
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(post, null, 2) }] }
        });
        return;
      }

      if (toolName === 'board_read') {
        const posts = readBoardMessages(
          args.for ? String(args.for) : undefined,
          typeof args.limit === 'number' ? args.limit : 15
        );
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(posts, null, 2) }] }
        });
        return;
      }

      if (toolName === 'github_list_repos') {
        const repos = await listRepos(typeof args.limit === 'number' ? args.limit : 15);
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(repos, null, 2) }] }
        });
        return;
      }

      if (toolName === 'github_list_prs') {
        const state = args.state === 'closed' || args.state === 'all' ? args.state : 'open';
        const prs = await listPrs(String(args.repo || ''), state, typeof args.limit === 'number' ? args.limit : 15);
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(prs, null, 2) }] }
        });
        return;
      }

      if (toolName === 'github_create_issue') {
        const url = await createIssue(
          String(args.repo || ''),
          String(args.title || ''),
          args.body ? String(args.body) : undefined
        );
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: url }] }
        });
        return;
      }

      if (toolName === 'github_pr_comment') {
        const out = await commentPr(
          String(args.repo || ''),
          Number(args.prNumber),
          String(args.body || '')
        );
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: out || 'Comment posted.' }] }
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
  app.use((_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 4178);
app.listen(PORT, '127.0.0.1', () => {
  console.log(`Phaeton backend listening on http://127.0.0.1:${PORT} (MCP: /mcp)`);
});
