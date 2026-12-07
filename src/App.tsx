import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Plug, RefreshCw, Sparkles, Check, Plus, Settings2, Copy } from 'lucide-react';

interface HermesProfile {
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
}

interface HermesStatus {
  connected: boolean;
  baseUrl: string;
  activeProfile: string;
  agentName: string;
  avatarUrl?: string;
  profiles: HermesProfile[];
  error?: string;
}

type AgentType = 'hermes' | 'muse' | 'agy';

interface ChatMessage {
  id: string;
  role: 'user' | 'agent' | 'handoff';
  profile?: string;
  missionId?: string;
  text?: string;
  agent?: string;
  avatarUrl?: string;
  type?: AgentType;
  from?: string;
  fromType?: AgentType;
  to?: string;
  toType?: AgentType;
  summary?: string;
  approved?: boolean;
}

interface Mission {
  id: string;
  title: string;
  agents: string[];
  time: string;
}

const DEMO_MISSIONS: Mission[] = [
  { id: 'm1', title: 'Kolaborasi Hermes × Muse.ai × Antigravity', agents: ['Muse', 'Hermes', 'Agy'], time: 'Aktif' }
];

function Avatar({ name, src, size = 'sm' }: { name: string; src?: string; size?: 'sm' | 'md' }) {
  const [failed, setFailed] = useState(false);
  const dim = size === 'md' ? 'w-9 h-9 text-xs' : 'w-7 h-7 text-[11px]';
  const initials = (name || 'H').slice(0, 2).toUpperCase();

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={name}
        onError={() => setFailed(true)}
        className={`${dim} rounded-xl object-cover shrink-0 border border-subtle`}
      />
    );
  }
  return (
    <div className={`${dim} rounded-xl pill-hermes grid place-items-center font-semibold shrink-0`}>
      {initials}
    </div>
  );
}

function pillClass(type?: AgentType) {
  if (type === 'muse') return 'pill-muse';
  if (type === 'agy') return 'pill-agy';
  return 'pill-hermes';
}

export default function App() {
  const [theme, setTheme] = useState<'theme-paper' | 'theme-dark' | 'theme-sakura'>('theme-paper');
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [status, setStatus] = useState<HermesStatus>({
    connected: false,
    baseUrl: '',
    activeProfile: 'default',
    agentName: 'Hermes',
    profiles: []
  });
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [showConnect, setShowConnect] = useState(false);
  const [showIntegrations, setShowIntegrations] = useState(false);

  // Integrations form
  const [museMode, setMuseMode] = useState<'meta-api' | 'webhook'>('meta-api');
  const [museUrl, setMuseUrl] = useState('https://api.meta.ai/v1/chat/completions');
  const [museModel, setMuseModel] = useState('muse-spark');
  const [museApiKey, setMuseApiKey] = useState('');
  const [museHasKey, setMuseHasKey] = useState(false);
  const [mcpToken, setMcpToken] = useState('');
  const [mcpHasToken, setMcpHasToken] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [savingIntegrations, setSavingIntegrations] = useState(false);
  const [hubHandoffs, setHubHandoffs] = useState<Array<{ id: string; from: string; to: string; title?: string; summary: string }>>([]);
  const [hubBoard, setHubBoard] = useState<Array<{ id: string; from: string; to?: string; message: string }>>([]);

  // Connect form
  const [gatewayUrl, setGatewayUrl] = useState('');
  const [authMode, setAuthMode] = useState<'token' | 'password' | 'none'>('token');
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [connectError, setConnectError] = useState('');
  const [connecting, setConnecting] = useState(false);

  // Missions & Chat
  const [missions, setMissions] = useState<Mission[]>(DEMO_MISSIONS);
  const [activeMission, setActiveMission] = useState('m1');
  const [viewMode, setViewMode] = useState<'profile' | 'all'>('profile');
  const [target, setTarget] = useState<'auto' | 'hermes' | 'gemini' | 'muse' | 'antigravity'>('auto');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function refreshStatus() {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/hermes/status');
      const data = (await res.json()) as HermesStatus;
      setStatus(data);
      if (data.baseUrl && !gatewayUrl) setGatewayUrl(data.baseUrl);
    } catch {
      // ignore
    } finally {
      setLoadingStatus(false);
    }
  }

  async function loadIntegrations() {
    try {
      const res = await fetch('/api/integrations');
      const data = await res.json();
      if (data.muse) {
        setMuseMode(data.muse.mode || 'meta-api');
        setMuseUrl(data.muse.apiUrl || 'https://api.meta.ai/v1/chat/completions');
        setMuseModel(data.muse.model || 'muse-spark');
        setMuseHasKey(Boolean(data.muse.hasApiKey));
      }
      if (data.mcp) {
        setMcpHasToken(Boolean(data.mcp.hasBearerToken));
      }
    } catch {
      // ignore
    }
  }

  async function loadHub() {
    try {
      const res = await fetch('/api/hub');
      if (!res.ok) return;
      const data = await res.json();
      setHubHandoffs(Array.isArray(data.handoffs) ? data.handoffs.slice(0, 5) : []);
      setHubBoard(Array.isArray(data.board) ? data.board.slice(0, 5) : []);
      if (Array.isArray(data.activity) && data.activity.length > 0) {
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const additions: ChatMessage[] = [];
          for (const act of data.activity) {
            const pId = `${act.id}-p`;
            const rId = `${act.id}-r`;
            if (!existingIds.has(pId)) {
              additions.push({
                id: pId,
                role: 'handoff',
                profile: act.profile,
                missionId: 'm1',
                from: act.source || 'MCP Client',
                fromType: 'agy',
                to: act.profile,
                toType: 'hermes',
                summary: act.prompt,
                approved: true
              });
            }
            if (!existingIds.has(rId)) {
              additions.push({
                id: rId,
                role: 'agent',
                profile: act.profile,
                missionId: 'm1',
                agent: act.profile,
                type: 'hermes',
                text: act.reply
              });
            }
          }
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((data) => {
        const ok = !data.authRequired || Boolean(data.authenticated);
        setAuthenticated(ok);
        setAuthChecked(true);
        if (ok) {
          refreshStatus();
          loadIntegrations();
          loadHub();
        }
      })
      .catch(() => {
        setAuthChecked(true);
        refreshStatus();
        loadIntegrations();
        loadHub();
      });
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    const id = setInterval(loadHub, 5000);
    return () => clearInterval(id);
  }, [authenticated]);

  async function handleAppLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: loginUser, password: loginPass })
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setAuthenticated(true);
        setLoginPass('');
        refreshStatus();
        loadIntegrations();
      } else {
        setLoginError(data.error || 'Login gagal.');
      }
    } catch {
      setLoginError('Gagal menghubungi server.');
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleSaveIntegrations(e: React.FormEvent) {
    e.preventDefault();
    setSavingIntegrations(true);
    try {
      await fetch('/api/integrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          muse: { mode: museMode, apiUrl: museUrl, model: museModel, apiKey: museApiKey },
          mcp: { bearerToken: mcpToken }
        })
      });
      setMuseApiKey('');
      setMcpToken('');
      await loadIntegrations();
      setShowIntegrations(false);
    } finally {
      setSavingIntegrations(false);
    }
  }

  async function handleApproveHandoff(idx: number) {
    const item = messages[idx];
    if (!item || item.approved) return;
    setMessages((prev) => prev.map((m, i) => (i === idx ? { ...m, approved: true } : m)));

    if (item.toType === 'muse') {
      try {
        const res = await fetch('/api/muse/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: item.summary || '' })
        });
        const data = await res.json();
        setMessages((prev) => [
          ...prev,
          {
            id: `muse-${Date.now()}`,
            role: 'agent',
            agent: 'Muse.ai',
            type: 'muse',
            text: data.reply || data.error || 'Tidak ada balasan dari Muse.ai.'
          }
        ]);
      } catch (err) {
        setMessages((prev) => [
          ...prev,
          {
            id: `muse-err-${Date.now()}`,
            role: 'agent',
            agent: 'Muse.ai',
            type: 'muse',
            text: `Gagal memanggil Muse.ai: ${err instanceof Error ? err.message : String(err)}`
          }
        ]);
      }
    }
  }

  async function handleConnect(e: React.FormEvent) {
    e.preventDefault();
    setConnecting(true);
    setConnectError('');
    try {
      const res = await fetch('/api/hermes/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: gatewayUrl, authMode, token, username, password })
      });
      const data = (await res.json()) as HermesStatus;
      setStatus(data);
      if (data.connected) {
        setShowConnect(false);
      } else {
        setConnectError(data.error || 'Gagal tersambung ke Hermes Gateway.');
      }
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Gagal tersambung.');
    } finally {
      setConnecting(false);
    }
  }

  async function handleSwitchProfile(name: string) {
    try {
      const res = await fetch('/api/hermes/profile/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (res.ok) {
        const data = (await res.json()) as HermesStatus;
        setStatus(data);
      }
    } catch {
      // ignore
    }
  }

  async function handleSend() {
    const text = input.trim();
    if (!text || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      profile: status.activeProfile,
      missionId: activeMission,
      text
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');

    if (target === 'gemini' || target === 'muse' || target === 'antigravity') {
      const toName = target === 'gemini' ? 'Gemini App' : target === 'muse' ? 'Muse.ai' : 'Antigravity';
      const toType: AgentType = target === 'muse' ? 'muse' : 'agy';
      try {
        await fetch('/api/hub/handoff', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: `Phaeton (${status.agentName})`,
            to: toName,
            summary: text
          })
        });
        await loadHub();
      } catch {
        // ignore
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `h-${Date.now()}`,
          role: 'handoff',
          profile: status.activeProfile,
          missionId: activeMission,
          from: status.agentName || 'Hermes',
          fromType: 'hermes',
          to: toName,
          toType,
          summary: `Context Handoff tersimpan untuk ${toName}: "${text}"`,
          approved: true
        }
      ]);
      return;
    }

    if (!status.connected) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'agent',
          profile: status.activeProfile,
          missionId: activeMission,
          agent: 'Phaeton',
          type: 'hermes',
          text: 'Hermes Gateway belum tersambung. Klik tombol Connect di sidebar kiri dulu ya.'
        }
      ]);
      return;
    }

    setSending(true);
    try {
      const res = await fetch('/api/hermes/prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text, profile: status.activeProfile })
      });
      const data = await res.json();
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'agent',
          profile: status.activeProfile,
          missionId: activeMission,
          agent: status.agentName,
          avatarUrl: status.avatarUrl,
          type: 'hermes',
          text: data.reply || data.error || 'Tidak ada balasan.'
        }
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'agent',
          profile: status.activeProfile,
          missionId: activeMission,
          agent: 'Phaeton',
          type: 'hermes',
          text: `Gagal mengirim ke Hermes: ${err instanceof Error ? err.message : String(err)}`
        }
      ]);
    } finally {
      setSending(false);
    }
  }

  const activeProfileObj = status.profiles.find((p) => p.name === status.activeProfile);

  if (!authChecked) {
    return (
      <div className={`${theme} app-shell h-screen grid place-items-center text-sm text-muted`}>
        Memuat Phaeton...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className={`${theme} app-shell h-screen grid place-items-center p-4 antialiased`}>
        <form onSubmit={handleAppLogin} className="surface-card border rounded-2xl p-6 w-full max-w-sm space-y-4 shadow-sm">
          <div className="space-y-1">
            <div className="font-semibold text-lg">Phaeton</div>
            <div className="text-xs text-muted">Masuk untuk mengakses orchestrator & Hermes VPS</div>
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted">Username</label>
            <input
              type="text"
              required
              autoFocus
              value={loginUser}
              onChange={(e) => setLoginUser(e.target.value)}
              className="w-full surface-panel border rounded-xl px-3 py-2 text-sm outline-none"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted">Password</label>
            <input
              type="password"
              required
              value={loginPass}
              onChange={(e) => setLoginPass(e.target.value)}
              className="w-full surface-panel border rounded-xl px-3 py-2 text-sm outline-none"
            />
          </div>
          {loginError && <div className="text-xs text-rose-500">{loginError}</div>}
          <button
            type="submit"
            disabled={loggingIn}
            className="w-full btn-primary rounded-xl py-2.5 text-sm font-medium hover:opacity-90 transition disabled:opacity-50"
          >
            {loggingIn ? 'Masuk...' : 'Sign In'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className={`${theme} app-shell flex flex-col md:flex-row h-screen overflow-hidden text-sm antialiased`}>
      {/* LEFT SIDEBAR */}
      <aside className="surface-sidebar w-full md:w-64 shrink-0 border-b md:border-b-0 md:border-r flex flex-col">
        <div className="px-4 py-3.5 flex items-center justify-between border-b border-subtle">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar name={status.agentName || 'Ph'} src={status.avatarUrl} />
            <div className="min-w-0">
              <div className="font-semibold text-sm leading-tight truncate">Phaeton</div>
              <button
                onClick={() => setShowConnect(true)}
                className="text-xs text-muted flex items-center gap-1.5 hover:opacity-80 transition"
              >
                <span className={`w-1.5 h-1.5 rounded-full inline-block ${status.connected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                {status.connected ? 'Hermes VPS • HTTPS' : 'Connect Gateway'}
              </button>
            </div>
          </div>
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value as typeof theme)}
            className="surface-card border rounded-lg px-2 py-1 text-xs outline-none cursor-pointer"
          >
            <option value="theme-paper">Paper</option>
            <option value="theme-dark">Dark</option>
            <option value="theme-sakura">Sakura</option>
          </select>
        </div>

        {/* Hermes Profiles */}
        <div className="px-3.5 pt-3.5 pb-2">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-xs font-medium text-muted uppercase tracking-wider">Hermes Profile</span>
            <button
              onClick={refreshStatus}
              title="Refresh profiles"
              className="text-muted hover:opacity-80 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {status.profiles.length === 0 ? (
            <button
              onClick={() => setShowConnect(true)}
              className="w-full surface-card border border-dashed rounded-xl px-3 py-2.5 text-xs text-muted flex items-center justify-center gap-1.5 hover:opacity-85 transition"
            >
              <Plug className="w-3.5 h-3.5" />
              Sambungkan Hermes Gateway
            </button>
          ) : (
            <div className="space-y-1.5">
              {status.profiles.map((p) => {
                const isActive = p.name === status.activeProfile;
                return (
                  <button
                    key={p.name}
                    onClick={() => handleSwitchProfile(p.name)}
                    className={`w-full text-left px-2.5 py-2 rounded-xl border transition flex items-center gap-2.5 ${
                      isActive ? 'active-item' : 'border-transparent hover:bg-black/5'
                    }`}
                  >
                    <Avatar name={p.agentName} src={p.avatarUrl} />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-xs truncate">{p.agentName}</div>
                      <div className="text-[11px] text-muted truncate">{p.name}</div>
                    </div>
                    {isActive && <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Missions */}
        <div className="px-3.5 pt-3 flex-1 overflow-y-auto">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-xs font-medium text-muted uppercase tracking-wider">Missions</span>
            <button
              onClick={() => {
                const id = `m-${Date.now()}`;
                setMissions((prev) => [{ id, title: `Mission #${prev.length + 1}`, agents: ['Hermes', 'Muse', 'Agy'], time: 'Baru' }, ...prev]);
                setActiveMission(id);
              }}
              className="text-xs pill-hermes px-2 py-0.5 rounded-md font-medium flex items-center gap-1 hover:opacity-85 transition"
            >
              <Plus className="w-3 h-3" /> Baru
            </button>
          </div>
          <div className="space-y-1">
            {missions.map((m) => (
              <button
                key={m.id}
                onClick={() => setActiveMission(m.id)}
                className={`w-full text-left px-3 py-2.5 rounded-xl border transition ${
                  m.id === activeMission ? 'active-item' : 'border-transparent hover:bg-black/5'
                }`}
              >
                <div className="font-medium text-xs truncate">{m.title}</div>
                <div className="flex items-center justify-between mt-1 text-[11px] text-muted">
                  <span>{m.agents.join(' · ')}</span>
                  <span>{m.time}</span>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="p-3 border-t border-subtle text-xs text-muted flex items-center justify-between">
          <span>MCP Bridge</span>
          <span className="px-2 py-0.5 rounded-full pill-hermes font-medium">Ready</span>
        </div>
      </aside>

      {/* CENTER STREAM */}
      <main className="flex-1 flex flex-col min-w-0">
        <header className="surface-panel px-5 py-3 border-b flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-semibold text-base truncate">
              {missions.find((m) => m.id === activeMission)?.title}
            </h1>
            <div className="text-xs text-muted flex items-center gap-2 mt-0.5">
              <span>Active:</span>
              <span className="pill-hermes px-2 py-0.5 rounded-full font-medium">
                {status.agentName} ({status.activeProfile})
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <div className="surface-card border rounded-full p-0.5 flex items-center gap-0.5">
              <button
                onClick={() => setViewMode('profile')}
                className={`px-2.5 py-0.5 rounded-full transition ${
                  viewMode === 'profile' ? 'pill-hermes font-medium' : 'text-muted hover:opacity-80'
                }`}
              >
                {status.agentName}
              </button>
              <button
                onClick={() => setViewMode('all')}
                className={`px-2.5 py-0.5 rounded-full transition ${
                  viewMode === 'all' ? 'pill-agy font-medium' : 'text-muted hover:opacity-80'
                }`}
              >
                All
              </button>
            </div>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4 max-w-3xl w-full mx-auto">
          {(() => {
            const visible = messages.filter((m) => {
              if (m.missionId && m.missionId !== activeMission) return false;
              if (viewMode === 'all') return true;
              return !m.profile || m.profile === status.activeProfile;
            });
            if (visible.length === 0) {
              return (
                <div className="h-full min-h-[240px] grid place-items-center text-center text-xs text-muted">
                  <div className="space-y-2 max-w-xs">
                    <div className="flex justify-center">
                      <Avatar name={status.agentName} src={status.avatarUrl} size="md" />
                    </div>
                    <div className="font-medium text-sm" style={{ color: 'var(--ink)' }}>
                      {status.agentName} ({status.activeProfile})
                    </div>
                    <div>
                      Belum ada pesan di sesi ini. Mulai chat di bawah, atau klik <span className="font-medium">All</span> di atas untuk melihat aktivitas semua agent.
                    </div>
                  </div>
                </div>
              );
            }
            return visible.map((m, idx) => {
              const profObj = m.profile ? status.profiles.find((p) => p.name === m.profile) : undefined;
              const resolvedName = profObj?.agentName || m.agent || 'Hermes';
              const resolvedAvatar = profObj?.avatarUrl || m.avatarUrl;
              const resolvedTo = m.toType === 'hermes' && profObj ? `${profObj.agentName} (${profObj.name})` : m.to;

              if (m.role === 'user') {
                return (
                  <div key={m.id} className="flex justify-end">
                    <div className="surface-card border rounded-2xl rounded-tr-sm px-4 py-3 max-w-xl shadow-sm leading-relaxed whitespace-pre-wrap">
                      {m.text}
                    </div>
                  </div>
                );
              }
              if (m.role === 'handoff') {
                return (
                  <div key={m.id} className="surface-panel border rounded-2xl p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className={`${pillClass(m.fromType)} px-2 py-0.5 rounded-full font-medium`}>{m.from}</span>
                        <span className="text-muted">→</span>
                        <span className={`${pillClass(m.toType)} px-2 py-0.5 rounded-full font-medium`}>{resolvedTo}</span>
                      </div>
                      {m.approved ? (
                        <span className="text-emerald-600 font-medium flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" /> Dijalankan
                        </span>
                      ) : (
                        <button
                          onClick={() => handleApproveHandoff(idx)}
                          className="btn-primary px-2.5 py-1 rounded-lg font-medium hover:opacity-90 transition"
                        >
                          Approve Handoff
                        </button>
                      )}
                    </div>
                    <div className="text-xs text-muted leading-relaxed">{m.summary}</div>
                  </div>
                );
              }
              return (
                <div key={m.id} className="flex items-start gap-2.5">
                  <Avatar name={resolvedName} src={resolvedAvatar} />
                  <div className="space-y-1 max-w-xl">
                    <div className={`text-xs font-medium ${pillClass(m.type)} inline-block px-2 py-0.5 rounded-full`}>
                      {resolvedName}
                    </div>
                    <div className="surface-card border rounded-2xl rounded-tl-sm px-4 py-3 leading-relaxed whitespace-pre-wrap">
                      {m.text}
                    </div>
                  </div>
                </div>
              );
            });
          })()}
          <div ref={chatEndRef} />
        </div>

        {/* Comfy Composer */}
        <div className="px-5 pb-4 pt-2 max-w-3xl w-full mx-auto">
          <div className="surface-card border rounded-2xl p-3 shadow-sm">
            <div className="flex flex-wrap items-center gap-1.5 mb-2 text-xs">
              <Sparkles className="w-3.5 h-3.5 text-muted" />
              {(['auto', 'hermes', 'gemini', 'muse', 'antigravity'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTarget(t)}
                  className={`px-2.5 py-0.5 rounded-full transition ${
                    target === t ? 'pill-hermes font-medium' : 'surface-panel border text-muted hover:opacity-85'
                  }`}
                >
                  {t === 'auto' ? 'Auto' : t === 'muse' ? '@muse.ai' : `@${t}`}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={`Kirim instruksi ke ${status.agentName} (${status.activeProfile})...`}
                className="flex-1 bg-transparent resize-none outline-none text-sm leading-relaxed placeholder:opacity-55"
              />
              <button
                onClick={handleSend}
                disabled={sending}
                className="btn-primary w-9 h-9 rounded-xl grid place-items-center hover:opacity-90 active:scale-95 transition shrink-0 disabled:opacity-50"
                title="Kirim"
              >
                <ArrowUp className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </main>

      {/* RIGHT INSPECTOR */}
      <aside className="surface-panel hidden lg:flex w-72 shrink-0 border-l flex-col p-4 space-y-4 overflow-y-auto">
        <div>
          <div className="text-xs font-medium text-muted uppercase tracking-wider mb-2">Active Agent</div>
          <div className="surface-card border rounded-xl p-3.5 space-y-2.5 text-xs">
            <div className="flex items-center gap-2.5">
              <Avatar name={status.agentName} src={status.avatarUrl} size="md" />
              <div className="min-w-0">
                <div className="font-semibold text-sm truncate">{status.agentName}</div>
                <div className="text-muted truncate">{status.activeProfile}</div>
              </div>
            </div>
            {activeProfileObj && (
              <div className="pt-2 border-t border-subtle space-y-1">
                {activeProfileObj.model && (
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Model</span>
                    <span className="font-mono truncate">{activeProfileObj.model}</span>
                  </div>
                )}
                {typeof activeProfileObj.enabledSkills === 'number' && (
                  <div className="flex justify-between gap-2">
                    <span className="text-muted">Skills</span>
                    <span>{activeProfileObj.enabledSkills} enabled</span>
                  </div>
                )}
              </div>
            )}
            <button
              onClick={() => setShowConnect(true)}
              className="w-full surface-panel border rounded-lg py-1.5 font-medium hover:opacity-85 transition"
            >
              {status.connected ? 'Gateway Settings' : 'Connect Gateway'}
            </button>
          </div>
        </div>

        <div>
          <div className="text-xs font-medium text-muted uppercase tracking-wider mb-2">Connected Agents</div>
          <div className="space-y-2 text-xs">
            <div className="surface-card border rounded-xl p-3 flex items-center justify-between">
              <div>
                <div className="font-medium">Hermes Gateway</div>
                <div className="text-muted">{status.connected ? 'HTTPS Connected' : 'Not connected'}</div>
              </div>
              <span className={`w-2 h-2 rounded-full ${status.connected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            </div>
            <button
              onClick={() => setShowIntegrations(true)}
              className="w-full text-left surface-card border rounded-xl p-3 flex items-center justify-between hover:opacity-85 transition"
            >
              <div>
                <div className="font-medium">Gemini App & Muse.ai</div>
                <div className="text-muted">Custom MCP Ready</div>
              </div>
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
            </button>
            <button
              onClick={() => setShowIntegrations(true)}
              className="w-full text-left surface-card border rounded-xl p-3 flex items-center justify-between hover:opacity-85 transition"
            >
              <div>
                <div className="font-medium">Antigravity</div>
                <div className="text-muted">MCP Bridge Ready</div>
              </div>
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
            </button>
            <button
              onClick={() => setShowIntegrations(true)}
              className="w-full surface-card border rounded-xl py-2 text-xs font-medium flex items-center justify-center gap-1.5 hover:opacity-85 transition"
            >
              <Settings2 className="w-3.5 h-3.5" />
              Integrations & MCP
            </button>
          </div>
        </div>

        {/* Context Handoffs */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-muted uppercase tracking-wider">Context Handoffs</span>
            <button onClick={loadHub} className="text-muted hover:opacity-80 transition" title="Refresh hub">
              <RefreshCw className="w-3 h-3" />
            </button>
          </div>
          {hubHandoffs.length === 0 ? (
            <div className="surface-card border rounded-xl p-3 text-xs text-muted">
              Belum ada handoff. Pakai <span className="font-mono">context_handoff_save</span> dari Gemini App / Muse.ai.
            </div>
          ) : (
            <div className="space-y-1.5 text-xs">
              {hubHandoffs.map((h) => (
                <div key={h.id} className="surface-card border rounded-xl p-2.5 space-y-1">
                  <div className="font-medium flex items-center gap-1 flex-wrap">
                    <span>⇄</span>
                    <span className="pill-muse px-1.5 py-0.5 rounded-md">{h.from}</span>
                    <span className="text-muted">→</span>
                    <span className="pill-agy px-1.5 py-0.5 rounded-md">{h.to}</span>
                  </div>
                  <div className="text-muted line-clamp-2">{h.summary}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Shared Board */}
        <div>
          <div className="text-xs font-medium text-muted uppercase tracking-wider mb-2">Shared Board</div>
          {hubBoard.length === 0 ? (
            <div className="surface-card border rounded-xl p-3 text-xs text-muted">
              Belum ada pesan di board.
            </div>
          ) : (
            <div className="space-y-1.5 text-xs">
              {hubBoard.map((b) => (
                <div key={b.id} className="surface-card border rounded-xl p-2.5 space-y-0.5">
                  <div className="font-medium">
                    {b.from} {b.to ? <span className="text-muted">→ {b.to}</span> : null}
                  </div>
                  <div className="text-muted line-clamp-2">{b.message}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* INTEGRATIONS MODAL */}
      {showIntegrations && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs grid place-items-center p-4">
          <form onSubmit={handleSaveIntegrations} className="surface-card border rounded-2xl p-5 w-full max-w-lg space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-base">MCP Bridge (Gemini App · Muse.ai · Antigravity)</h2>
              <button type="button" onClick={() => setShowIntegrations(false)} className="text-muted text-xs hover:opacity-80">
                Tutup
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="surface-panel border rounded-xl p-3 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">MCP URL (Gemini App / Muse.ai)</span>
                  <span className="font-mono truncate">{window.location.origin}/mcp{mcpHasToken ? '/<token>' : ''}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">Stdio Command (Antigravity)</span>
                  <span className="font-mono">npm run mcp</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const snippet = JSON.stringify(
                      {
                        mcpServers: {
                          phaeton: {
                            command: 'npm',
                            args: ['run', 'mcp'],
                            cwd: 'C:\\Users\\megum\\.gemini\\antigravity\\scratch\\phaeton'
                          }
                        }
                      },
                      null,
                      2
                    );
                    navigator.clipboard?.writeText(snippet);
                    setCopiedMcp(true);
                    setTimeout(() => setCopiedMcp(false), 2000);
                  }}
                  className="mt-1 inline-flex items-center gap-1.5 pill-agy px-2.5 py-1 rounded-lg font-medium hover:opacity-85 transition"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedMcp ? 'Tersalin!' : 'Copy Antigravity MCP JSON'}
                </button>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-muted">
                  MCP Secret Token {mcpHasToken && <span className="text-emerald-600">(aktif)</span>}
                </label>
                <input
                  type="password"
                  value={mcpToken}
                  onChange={(e) => setMcpToken(e.target.value)}
                  placeholder={mcpHasToken ? 'Biarkan kosong untuk pakai token tersimpan' : 'Masukkan token rahasia...'}
                  className="w-full surface-panel border rounded-xl px-3 py-2 text-xs outline-none"
                />
                <div className="text-[11px] text-muted">
                  Bisa dipakai di URL (<span className="font-mono">/mcp/&lt;token&gt;</span>) atau header <span className="font-mono">Authorization: Bearer</span>.
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingIntegrations}
              className="w-full btn-primary rounded-xl py-2.5 font-medium hover:opacity-90 transition disabled:opacity-50"
            >
              {savingIntegrations ? 'Menyimpan...' : 'Simpan'}
            </button>
          </form>
        </div>
      )}

      {/* CONNECT MODAL */}
      {showConnect && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs grid place-items-center p-4">
          <form onSubmit={handleConnect} className="surface-card border rounded-2xl p-5 w-full max-w-md space-y-3.5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-base">Connect Hermes Gateway</h2>
              <button type="button" onClick={() => setShowConnect(false)} className="text-muted text-xs hover:opacity-80">
                Tutup
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-muted">Gateway URL (HTTPS)</label>
              <input
                type="text"
                required
                value={gatewayUrl}
                onChange={(e) => setGatewayUrl(e.target.value)}
                placeholder="https://hermes.domainkamu.com"
                className="w-full surface-panel border rounded-xl px-3 py-2 text-sm outline-none"
              />
            </div>

            <div className="flex gap-1.5 text-xs">
              {(['token', 'password', 'none'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setAuthMode(m)}
                  className={`flex-1 py-1.5 rounded-lg border capitalize transition ${
                    authMode === m ? 'pill-hermes border-transparent font-medium' : 'surface-panel text-muted'
                  }`}
                >
                  {m === 'none' ? 'Open' : m}
                </button>
              ))}
            </div>

            {authMode === 'token' && (
              <div className="space-y-1">
                <label className="text-xs text-muted">Session Token</label>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="HERMES_DASHBOARD_SESSION_TOKEN"
                  className="w-full surface-panel border rounded-xl px-3 py-2 text-sm outline-none"
                />
              </div>
            )}

            {authMode === 'password' && (
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-xs text-muted">Username</label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full surface-panel border rounded-xl px-3 py-2 text-sm outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted">Password</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full surface-panel border rounded-xl px-3 py-2 text-sm outline-none"
                  />
                </div>
              </div>
            )}

            {connectError && <div className="text-xs text-rose-500">{connectError}</div>}

            <button
              type="submit"
              disabled={connecting}
              className="w-full btn-primary rounded-xl py-2.5 font-medium hover:opacity-90 transition disabled:opacity-50"
            >
              {connecting ? 'Menyambungkan...' : 'Save & Connect'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
