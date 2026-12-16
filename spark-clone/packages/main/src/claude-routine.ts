import { CLAUDE_STATUS, type RoutineFireResult } from '@app/shared';

/**
 * Starts a Claude Code routine through its API trigger when a Notion task is
 * handed to Claude ("Assign to Claude"). Docs:
 * https://platform.claude.com/docs/en/api/claude-code/routines-fire
 *
 * Never retried automatically: the endpoint has no idempotency key, so a retry
 * after an ambiguous failure can start a second session. The user retries.
 */

/** Only the routines fire endpoint may receive the routine token. */
const ROUTINE_URL =
  /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/[A-Za-z0-9_-]+\/fire$/;

export function validRoutineUrl(url: string): boolean {
  return ROUTINE_URL.test(url.trim());
}

/** Per-routine tokens from claude.ai/code/routines, not an Anthropic API key. */
export function validRoutineToken(token: string): boolean {
  return /^sk-ant-oat01-\S+$/.test(token.trim());
}

export interface FireDeps {
  url: string | null;
  token: string | null;
  /** Re-reads the task from Notion: its current status and page URL. */
  readTask(pageId: string): Promise<{ status: string | null; url: string }>;
  fetch: typeof fetch;
}

export function fireText(pageUrl: string, pageId: string): string {
  return `Notion task ${pageUrl} (page id ${pageId}) was assigned to Claude.`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

/**
 * Fire the routine for one task, once, if it is still assigned to Claude.
 * Called after the Undo window closed without an undo.
 */
export async function fireTaskRoutine(deps: FireDeps, pageId: string): Promise<RoutineFireResult> {
  const { url, token } = deps;
  if (!url || !token) return { outcome: 'not-configured' };
  if (!validRoutineUrl(url)) return { outcome: 'not-configured' };

  let task: { status: string | null; url: string };
  try {
    task = await deps.readTask(pageId);
  } catch (err) {
    return {
      outcome: 'failed',
      error: `couldn't check the task in Notion (${err instanceof Error ? err.message : String(err)})`,
    };
  }
  // Undone, moved on, or changed in Notion meanwhile: send nothing.
  if (task.status !== CLAUDE_STATUS) return { outcome: 'skipped', status: task.status };

  let res: Response;
  try {
    res = await deps.fetch(url.trim(), {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${token.trim()}`,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: fireText(task.url, pageId) }),
    });
  } catch (err) {
    // A timeout may still have started a session; say so instead of guessing.
    return {
      outcome: 'failed',
      error: `no answer from Claude (${err instanceof Error ? err.message : String(err)}). Check claude.ai/code before retrying`,
    };
  }

  const body = (await res.json().catch(() => null)) as Json | null;
  if (res.ok && body?.['type'] === 'routine_fire') {
    return {
      outcome: 'started',
      sessionId: String(body['claude_code_session_id'] ?? ''),
      sessionUrl: String(body['claude_code_session_url'] ?? ''),
    };
  }
  if (res.status === 429) {
    const after = Number(res.headers.get('retry-after'));
    return {
      outcome: 'failed',
      error: 'the routine hit its hourly limit',
      retryAfter: Number.isFinite(after) && after > 0 ? after : undefined,
    };
  }
  const message = (body?.['error']?.['message'] as string | undefined) ?? `HTTP ${res.status}`;
  return { outcome: 'failed', error: message };
}
