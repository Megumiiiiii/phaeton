import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function runGh(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('gh', args, {
      timeout: 20_000,
      maxBuffer: 1024 * 1024
    });
    return stdout.trim();
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string };
    throw new Error(e.stderr?.trim() || e.message || 'gh command failed');
  }
}

export async function listRepos(limit = 15): Promise<unknown> {
  const out = await runGh([
    'repo',
    'list',
    '--limit',
    String(Math.min(Math.max(limit, 1), 30)),
    '--json',
    'nameWithOwner,description,isPrivate,updatedAt,url'
  ]);
  return JSON.parse(out || '[]');
}

export async function listPrs(repo: string, state: 'open' | 'closed' | 'all' = 'open', limit = 15): Promise<unknown> {
  const out = await runGh([
    'pr',
    'list',
    '-R',
    repo,
    '--state',
    state,
    '--limit',
    String(Math.min(Math.max(limit, 1), 30)),
    '--json',
    'number,title,state,author,headRefName,updatedAt,url'
  ]);
  return JSON.parse(out || '[]');
}

export async function createIssue(repo: string, title: string, body?: string): Promise<string> {
  const args = ['issue', 'create', '-R', repo, '--title', title];
  if (body) args.push('--body', body);
  return runGh(args);
}

export async function commentPr(repo: string, prNumber: number | string, body: string): Promise<string> {
  return runGh(['pr', 'comment', String(prNumber), '-R', repo, '--body', body]);
}
