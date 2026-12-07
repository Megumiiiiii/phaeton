/**
 * Phaeton stdio MCP Bridge
 * Forwards JSON-RPC 2.0 MCP calls from Antigravity (or any local MCP client)
 * to the running Phaeton server's /mcp endpoint.
 */
import readline from 'node:readline';

const PHAETON_MCP_URL = process.env.PHAETON_MCP_URL || 'http://127.0.0.1:4178/mcp';

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const payload = JSON.parse(trimmed);
    const res = await fetch(PHAETON_MCP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (payload.id !== undefined) {
      process.stdout.write(`${JSON.stringify(data)}\n`);
    }
  } catch (err) {
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) }
      })}\n`
    );
  }
});
