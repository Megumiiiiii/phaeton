import fs from 'node:fs';
import path from 'node:path';

export interface ContextHandoff {
  id: string;
  from: string;
  to: string;
  title?: string;
  summary: string;
  notes?: string;
  createdAt: string;
  consumed?: boolean;
}

export interface BoardPost {
  id: string;
  from: string;
  to?: string;
  message: string;
  createdAt: string;
}

interface HubData {
  handoffs: ContextHandoff[];
  board: BoardPost[];
}

const HUB_PATH = path.resolve(process.cwd(), '.phaeton-hub.json');

function loadHub(): HubData {
  if (!fs.existsSync(HUB_PATH)) return { handoffs: [], board: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(HUB_PATH, 'utf8')) as Partial<HubData>;
    return {
      handoffs: Array.isArray(parsed.handoffs) ? parsed.handoffs : [],
      board: Array.isArray(parsed.board) ? parsed.board : []
    };
  } catch {
    return { handoffs: [], board: [] };
  }
}

function saveHub(data: HubData) {
  fs.writeFileSync(HUB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

export function getHubState(): HubData {
  return loadHub();
}

export function saveContextHandoff(input: {
  from: string;
  to: string;
  title?: string;
  summary: string;
  notes?: string;
}): ContextHandoff {
  const data = loadHub();
  const item: ContextHandoff = {
    id: `ho-${Date.now()}`,
    from: input.from.trim(),
    to: input.to.trim(),
    title: input.title?.trim() || undefined,
    summary: input.summary.trim(),
    notes: input.notes?.trim() || undefined,
    createdAt: new Date().toISOString(),
    consumed: false
  };
  data.handoffs.unshift(item);
  data.handoffs = data.handoffs.slice(0, 50);
  saveHub(data);
  return item;
}

export function pullContextHandoffs(to?: string, limit = 5): ContextHandoff[] {
  const data = loadHub();
  const needle = to?.trim().toLowerCase();
  const matched = needle
    ? data.handoffs.filter((h) => h.to.toLowerCase().includes(needle) || h.to.toLowerCase() === 'all')
    : data.handoffs;
  return matched.slice(0, Math.max(1, Math.min(limit, 20)));
}

export function postBoardMessage(input: { from: string; to?: string; message: string }): BoardPost {
  const data = loadHub();
  const post: BoardPost = {
    id: `bd-${Date.now()}`,
    from: input.from.trim(),
    to: input.to?.trim() || undefined,
    message: input.message.trim(),
    createdAt: new Date().toISOString()
  };
  data.board.unshift(post);
  data.board = data.board.slice(0, 100);
  saveHub(data);
  return post;
}

export function readBoardMessages(target?: string, limit = 15): BoardPost[] {
  const data = loadHub();
  const needle = target?.trim().toLowerCase();
  const matched = needle
    ? data.board.filter((b) => !b.to || b.to.toLowerCase().includes(needle) || b.to.toLowerCase() === 'all')
    : data.board;
  return matched.slice(0, Math.max(1, Math.min(limit, 50)));
}
