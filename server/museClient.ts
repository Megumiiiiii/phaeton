export interface MuseConfig {
  mode: 'meta-api' | 'webhook';
  apiUrl: string;
  apiKey?: string;
  model?: string;
}

export interface IntegrationsConfig {
  muse: MuseConfig;
  antigravity: {
    cliCommand?: string;
  };
  mcp: {
    bearerToken?: string;
  };
}

export const DEFAULT_INTEGRATIONS: IntegrationsConfig = {
  muse: {
    mode: 'meta-api',
    apiUrl: 'https://api.meta.ai/v1/chat/completions',
    apiKey: '',
    model: 'muse-spark'
  },
  antigravity: {
    cliCommand: ''
  },
  mcp: {
    bearerToken: ''
  }
};

export async function askMuse(config: MuseConfig, prompt: string, context?: string): Promise<string> {
  if (!config.apiUrl?.trim()) {
    throw new Error('Muse.ai belum dikonfigurasi. Buka Integrations di panel kanan dulu ya.');
  }

  if (config.mode === 'webhook') {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
    const res = await fetch(config.apiUrl.trim(), {
      method: 'POST',
      headers,
      body: JSON.stringify({ prompt, context })
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Muse webhook gagal (${res.status}): ${text || res.statusText}`);
    }
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return String(data.reply || data.text || data.output || JSON.stringify(data));
  }

  if (!config.apiKey?.trim()) {
    throw new Error('API Key Muse.ai (Meta Model API) belum diisi di Integrations.');
  }

  const messages = [
    ...(context ? [{ role: 'system', content: context }] : []),
    { role: 'user', content: prompt }
  ];

  const res = await fetch(config.apiUrl.trim(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey.trim()}`
    },
    body: JSON.stringify({
      model: config.model || 'muse-spark',
      messages
    })
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Muse API gagal (${res.status}): ${text || res.statusText}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content?.trim() || '(Muse.ai tidak mengembalikan teks)';
}
