import WebSocket from 'ws';
import crypto from 'node:crypto';

export interface HermesConnectionConfig {
  baseUrl: string;
  authMode: 'token' | 'password' | 'none';
  token?: string;
  username?: string;
  password?: string;
}

export interface HermesProfile {
  name: string;
  agentName: string;
  avatarUrl?: string;
  model?: string;
  provider?: string;
  workspace?: string;
  skillCount?: number;
  enabledSkills?: number;
  isDefault?: boolean;
  isActive?: boolean;
  gatewayRunning?: boolean;
}

export interface HermesStatus {
  connected: boolean;
  baseUrl: string;
  activeProfile: string;
  agentName: string;
  avatarUrl?: string;
  profiles: HermesProfile[];
  error?: string;
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export class HermesGatewayClient {
  private config: HermesConnectionConfig | null = null;
  private cookieHeader = '';
  private selectedProfile: string | null = null;

  setConfig(cfg: HermesConnectionConfig) {
    this.config = {
      ...cfg,
      baseUrl: normalizeBaseUrl(cfg.baseUrl)
    };
    this.cookieHeader = '';
  }

  getConfig(): HermesConnectionConfig | null {
    return this.config;
  }

  private buildHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...extra
    };
    if (this.config?.authMode === 'token' && this.config.token) {
      headers.Authorization = `Bearer ${this.config.token}`;
    }
    if (this.cookieHeader) {
      headers.Cookie = this.cookieHeader;
    }
    return headers;
  }

  private captureCookies(res: Response) {
    const setCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [];
    if (setCookies.length === 0) return;

    const jar = new Map<string, string>();
    if (this.cookieHeader) {
      for (const pair of this.cookieHeader.split(';')) {
        const [k, ...v] = pair.trim().split('=');
        if (k) jar.set(k, v.join('='));
      }
    }
    for (const raw of setCookies) {
      const first = raw.split(';')[0]?.trim();
      if (!first) continue;
      const [k, ...v] = first.split('=');
      if (k) jar.set(k, v.join('='));
    }
    this.cookieHeader = Array.from(jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  async authenticate(): Promise<void> {
    if (!this.config) throw new Error('Hermes gateway belum dikonfigurasi.');
    if (this.config.authMode === 'password') {
      const res = await fetch(`${this.config.baseUrl}/auth/password-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          provider: 'basic',
          username: this.config.username || '',
          password: this.config.password || ''
        })
      });
      this.captureCookies(res);
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Password login gagal (${res.status}): ${text || res.statusText}`);
      }
    }
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    if (!this.config) throw new Error('Hermes gateway belum dikonfigurasi.');
    const res = await fetch(`${this.config.baseUrl}${path}`, {
      ...init,
      headers: this.buildHeaders(init?.headers as Record<string, string> | undefined)
    });
    this.captureCookies(res);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Gateway ${path} gagal (${res.status}): ${text || res.statusText}`);
    }
    return res.json() as Promise<T>;
  }

  private resolveAvatarUrl(rawAvatar: unknown, profileName?: string): string | undefined {
    if (typeof rawAvatar !== 'string' || !rawAvatar.trim()) return undefined;
    const trimmed = rawAvatar.trim();
    if (/^data:image\//i.test(trimmed)) return trimmed;
    const encoded = encodeURIComponent(trimmed);
    const prof = profileName ? `&profile=${encodeURIComponent(profileName)}` : '';
    return `/api/hermes/avatar?src=${encoded}${prof}`;
  }

  async fetchAvatar(src: string): Promise<{ buffer: Buffer; contentType: string }> {
    if (!this.config) throw new Error('Hermes gateway belum dikonfigurasi.');
    const url = /^https?:\/\//i.test(src)
      ? src
      : `${this.config.baseUrl}${src.startsWith('/') ? '' : '/'}${src}`;
    const res = await fetch(url, { headers: this.buildHeaders() });
    if (!res.ok) throw new Error(`Gagal memuat avatar (${res.status})`);
    const contentType = res.headers.get('content-type') || 'image/png';
    const arrayBuffer = await res.arrayBuffer();
    return { buffer: Buffer.from(arrayBuffer), contentType };
  }

  private async fetchProfilesViaWs(): Promise<{
    profiles: Array<Record<string, unknown>>;
    avatars: Map<string, string>;
  } | null> {
    if (!this.config) return null;
    try {
      const ws = await this.openGatewayWs();
      return await new Promise((resolve) => {
        const pending = new Map<string, (val: unknown) => void>();
        let seq = 1;
        let settled = false;

        const done = (val: { profiles: Array<Record<string, unknown>>; avatars: Map<string, string> } | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { ws.close(); } catch { /* ignore */ }
          resolve(val);
        };

        const timer = setTimeout(() => done(null), 10_000);

        const rpc = (method: string, params: Record<string, unknown>) =>
          new Promise<unknown>((res) => {
            const id = `p-${seq++}`;
            pending.set(id, res);
            ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
          });

        ws.on('message', (raw) => {
          try {
            const msg = JSON.parse(raw.toString());
            if (msg.id && pending.has(String(msg.id))) {
              const fn = pending.get(String(msg.id))!;
              pending.delete(String(msg.id));
              fn(msg.error ? null : msg.result);
            }
          } catch {
            // ignore
          }
        });

        ws.on('open', async () => {
          try {
            const listRes = (await rpc('profiles.list', { include_sessions: true })) as
              | { profiles?: Array<Record<string, unknown>> }
              | Array<Record<string, unknown>>
              | null;
            const list = Array.isArray(listRes)
              ? listRes
              : Array.isArray(listRes?.profiles)
                ? listRes.profiles
                : [];

            const avatars = new Map<string, string>();
            await Promise.all(
              list.map(async (p) => {
                const name = String(p.name || '');
                if (!name || p.has_avatar === false) return;
                const asset = (await rpc('profiles.get_asset', { name, asset: 'avatar' })) as
                  | { found?: boolean; data?: string }
                  | null;
                if (asset?.found && typeof asset.data === 'string' && asset.data.startsWith('data:image/')) {
                  avatars.set(name, asset.data);
                }
              })
            );
            done({ profiles: list, avatars });
          } catch {
            done(null);
          }
        });

        ws.on('error', () => done(null));
        ws.on('close', () => {
          if (!settled) done(null);
        });
      });
    } catch {
      return null;
    }
  }

  async getStatus(): Promise<HermesStatus> {
    if (!this.config) {
      return {
        connected: false,
        baseUrl: '',
        activeProfile: 'default',
        agentName: 'Hermes',
        profiles: []
      };
    }

    try {
      if (this.config.authMode === 'password' && !this.cookieHeader) {
        await this.authenticate();
      }

      const [statusData, profilesData, wsData] = await Promise.all([
        this.requestJson<Record<string, unknown>>('/api/status').catch((): Record<string, unknown> => ({})),
        this.requestJson<{
          profiles?: Array<Record<string, unknown>>;
          active?: string;
        }>('/api/profiles').catch(() => ({ profiles: [], active: 'default' })),
        this.fetchProfilesViaWs()
      ]);

      const activeName =
        this.selectedProfile ||
        (profilesData.active as string) ||
        (statusData.active_profile as string) ||
        'default';

      const globalAgentName =
        (statusData.agent_name as string) ||
        (statusData.assistant_name as string) ||
        (statusData.name as string) ||
        'Hermes';

      const globalAvatar = this.resolveAvatarUrl(
        statusData.avatar_url || statusData.avatar || statusData.pfp,
        activeName
      );

      const wsByName = new Map<string, Record<string, unknown>>();
      for (const wp of wsData?.profiles || []) {
        if (typeof wp.name === 'string') wsByName.set(wp.name, wp);
      }

      const httpProfiles = Array.isArray(profilesData.profiles) ? profilesData.profiles : [];
      const rawProfiles = httpProfiles.length > 0 ? httpProfiles : (wsData?.profiles || []);

      const profiles: HermesProfile[] = rawProfiles.map((p) => {
        const name = String(p.name || 'default');
        const wsMeta = wsByName.get(name) || {};
        const uiMeta = (wsMeta.ui_meta || p.ui_meta || {}) as Record<string, unknown>;
        const hermesBots = (uiMeta['hermes-bots'] || {}) as Record<string, unknown>;
        const metaTitle = typeof hermesBots.title === 'string' ? hermesBots.title.trim() : '';
        const agentName = String(
          metaTitle ||
            wsMeta.display_name ||
            p.display_name ||
            wsMeta.bot_title ||
            p.bot_title ||
            wsMeta.title ||
            p.title ||
            wsMeta.agent_name ||
            p.agent_name ||
            p.assistant_name ||
            (name === activeName ? globalAgentName : name)
        );
        const avatarUrl =
          wsData?.avatars.get(name) ||
          this.resolveAvatarUrl(p.avatar_url || p.avatar || p.pfp, name) ||
          (name === activeName ? globalAvatar : undefined);
        return {
          name,
          agentName,
          avatarUrl,
          model: typeof p.model === 'string' ? p.model : undefined,
          provider: typeof p.provider === 'string' ? p.provider : undefined,
          workspace: typeof p.default_workspace === 'string'
            ? p.default_workspace
            : typeof p.path === 'string'
              ? p.path
              : undefined,
          skillCount: typeof p.total_skills === 'number' ? p.total_skills : typeof p.skill_count === 'number' ? p.skill_count : undefined,
          enabledSkills: typeof p.enabled_skills === 'number' ? p.enabled_skills : undefined,
          isDefault: Boolean(p.is_default),
          isActive: name === activeName || Boolean(p.is_active),
          gatewayRunning: Boolean(p.gateway_running)
        };
      });

      const activeObj = profiles.find((p) => p.name === activeName);

      return {
        connected: true,
        baseUrl: this.config.baseUrl,
        activeProfile: activeName,
        agentName: activeObj?.agentName || globalAgentName,
        avatarUrl: activeObj?.avatarUrl || globalAvatar,
        profiles
      };
    } catch (err) {
      return {
        connected: false,
        baseUrl: this.config.baseUrl,
        activeProfile: 'default',
        agentName: 'Hermes',
        profiles: [],
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  async switchProfile(name: string): Promise<HermesStatus> {
    this.selectedProfile = name;
    await this.requestJson('/api/profile/switch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    }).catch(() => undefined);
    return this.getStatus();
  }

  private async mintWsTicket(): Promise<string | null> {
    const paths = ['/api/auth/ws-ticket', '/api/webapp/socket-ticket?socket=gateway'];
    for (const p of paths) {
      try {
        const res = await this.requestJson<{ ticket?: string }>(p, { method: 'POST' });
        if (typeof res.ticket === 'string' && res.ticket) return res.ticket;
      } catch {
        // try next
      }
    }
    return null;
  }

  private async openGatewayWs(): Promise<WebSocket> {
    if (!this.config) throw new Error('Hermes gateway belum dikonfigurasi.');
    if (this.config.authMode === 'password' && !this.cookieHeader) {
      await this.authenticate();
    }
    const wsBase = this.config.baseUrl.replace(/^http/i, 'ws');
    const headers = this.cookieHeader ? { Cookie: this.cookieHeader } : undefined;

    const ticket = await this.mintWsTicket();
    if (ticket) {
      return new WebSocket(`${wsBase}/api/ws`, ['hermes-gateway-v1', `hermes-gateway-ticket.${ticket}`], {
        headers
      });
    }

    if (this.config.authMode === 'token' && this.config.token) {
      return new WebSocket(
        `${wsBase}/api/ws?token=${encodeURIComponent(this.config.token)}`,
        ['hermes-gateway-v1'],
        { headers }
      );
    }

    return new WebSocket(`${wsBase}/api/ws`, ['hermes-gateway-v1'], { headers });
  }

  async listSessions(profileName?: string, limit = 15): Promise<Array<Record<string, unknown>>> {
    if (!this.config) throw new Error('Hermes gateway belum dikonfigurasi.');
    if (this.config.authMode === 'password' && !this.cookieHeader) {
      await this.authenticate();
    }
    const safeLimit = Math.min(Math.max(limit, 1), 50);
    const prof = profileName ? `&profile=${encodeURIComponent(profileName)}` : '';
    const data = await this.requestJson<unknown>(`/api/sessions?limit=${safeLimit}&order=recent${prof}`);
    const list = Array.isArray(data)
      ? data
      : Array.isArray((data as Record<string, unknown>)?.sessions)
        ? ((data as Record<string, unknown>).sessions as Array<Record<string, unknown>>)
        : [];
    return list.slice(0, safeLimit).map((s) => ({
      id: s.session_id || s.id,
      title: s.title || s.name || '(untitled)',
      source: s.source || s.platform || undefined,
      preview: typeof s.preview === 'string' ? s.preview.slice(0, 160) : undefined,
      messageCount: s.message_count ?? s.messages_count ?? undefined,
      lastActive: s.last_active || s.updated_at || undefined
    }));
  }

  async readSession(sessionId: string, profileName?: string, limit = 30): Promise<Array<Record<string, unknown>>> {
    if (!this.config) throw new Error('Hermes gateway belum dikonfigurasi.');
    if (this.config.authMode === 'password' && !this.cookieHeader) {
      await this.authenticate();
    }
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const prof = profileName ? `&profile=${encodeURIComponent(profileName)}` : '';
    const data = await this.requestJson<unknown>(
      `/api/sessions/${encodeURIComponent(sessionId)}/messages?limit=${safeLimit}&order=oldest${prof}`
    );
    const list = Array.isArray(data)
      ? data
      : Array.isArray((data as Record<string, unknown>)?.messages)
        ? ((data as Record<string, unknown>).messages as Array<Record<string, unknown>>)
        : [];
    return list.slice(-safeLimit).map((m) => {
      const rawContent = typeof m.content === 'string'
        ? m.content
        : typeof m.text === 'string'
          ? m.text
          : JSON.stringify(m.content ?? '');
      return {
        role: m.role || m.sender || 'unknown',
        content: rawContent.length > 2000 ? `${rawContent.slice(0, 2000)}…` : rawContent,
        timestamp: m.timestamp || m.created_at || undefined
      };
    });
  }

  async sendPrompt(prompt: string, profileName?: string, existingSessionId?: string): Promise<string> {
    if (!this.config) throw new Error('Hermes gateway belum dikonfigurasi.');
    const targetProfile = profileName || this.selectedProfile || 'default';
    const ws = await this.openGatewayWs();

    return new Promise<string>((resolve, reject) => {
      let fullText = '';
      let settled = false;
      const openId = `open-${Date.now()}`;
      const submitId = `submit-${Date.now()}`;
      let sessionId = '';

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { ws.close(); } catch { /* ignore */ }
        if (err) reject(err);
        else resolve(fullText.trim() || '(Hermes menyelesaikan task tanpa teks balasan)');
      };

      const timer = setTimeout(() => {
        finish(fullText ? undefined : new Error('Timeout menunggu respon dari Hermes Gateway.'));
      }, 90_000);

      ws.on('open', () => {
        if (existingSessionId && existingSessionId.trim()) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: openId,
              method: 'session.resume',
              params: {
                session_id: existingSessionId.trim(),
                ...(targetProfile ? { profile: targetProfile } : {})
              }
            })
          );
        } else {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: openId,
              method: 'session.create',
              params: {
                source: 'gui',
                request_id: crypto.randomUUID(),
                client: { name: 'phaeton', version: '0.1.0' },
                ...(targetProfile ? { profile: targetProfile } : {})
              }
            })
          );
        }
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.id === openId) {
            if (msg.error) {
              finish(new Error(`${existingSessionId ? 'session.resume' : 'session.create'}: ${JSON.stringify(msg.error)}`));
              return;
            }
            const res = msg.result || {};
            sessionId = String(res.session_id || res.live_session_id || res.id || existingSessionId || '');
            if (!sessionId) {
              finish(new Error('Hermes tidak mengembalikan session_id.'));
              return;
            }
            ws.send(
              JSON.stringify({
                jsonrpc: '2.0',
                id: submitId,
                method: 'prompt.submit',
                params: {
                  session_id: sessionId,
                  text: prompt,
                  input_id: crypto.randomUUID(),
                  ...(targetProfile ? { profile: targetProfile } : {})
                }
              })
            );
            return;
          }

          if (msg.id === submitId) {
            if (msg.error) {
              const retryId = `${submitId}-retry`;
              if (msg.error.code === 4001 && targetProfile) {
                ws.send(
                  JSON.stringify({
                    jsonrpc: '2.0',
                    id: retryId,
                    method: 'prompt.submit',
                    params: {
                      session_id: sessionId,
                      text: prompt
                    }
                  })
                );
                return;
              }
              finish(new Error(`prompt.submit: ${JSON.stringify(msg.error)}`));
            }
            return;
          }

          if (msg.id === `${submitId}-retry`) {
            if (msg.error) {
              finish(new Error(`prompt.submit retry: ${JSON.stringify(msg.error)}`));
            }
            return;
          }

          if (msg.method === 'event' && msg.params) {
            const ev = msg.params as Record<string, unknown>;
            const payload = (ev.payload && typeof ev.payload === 'object' ? ev.payload : ev) as Record<string, unknown>;
            const type = String(ev.type || ev.event || '');
            if (type === 'message.delta' || type === 'assistant.delta') {
              const delta = payload.delta ?? payload.text ?? payload.content ?? ev.delta ?? ev.text ?? '';
              if (typeof delta === 'string') fullText += delta;
            } else if (
              type === 'message.complete' ||
              type === 'message.done' ||
              type === 'turn.complete' ||
              type === 'run.completed' ||
              type === 'prompt.complete'
            ) {
              const finalText = payload.text ?? payload.content ?? ev.text ?? ev.content;
              if (!fullText && typeof finalText === 'string') fullText = finalText;
              finish();
            } else if (type === 'error' || type === 'run.failed') {
              const errMsg = payload.message ?? payload.error ?? ev.message ?? ev.error ?? 'Hermes error';
              finish(new Error(String(errMsg)));
            }
          }
        } catch {
          // ignore non-JSON frames
        }
      });

      ws.on('error', (err) => finish(err instanceof Error ? err : new Error(String(err))));
      ws.on('close', () => {
        if (!settled) finish();
      });
    });
  }
}
