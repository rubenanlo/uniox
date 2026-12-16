import { describe, expect, it, vi } from 'vitest';
import { CLAUDE_STATUS } from '@app/shared';
import {
  fireTaskRoutine,
  fireText,
  validRoutineToken,
  validRoutineUrl,
  type FireDeps,
} from '../src/claude-routine';
import { settleOnce } from '../../renderer/src/lib/undoSettle';

const URL_ = 'https://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire';
const TOKEN = 'sk-ant-oat01-secret';
const PAGE = '2c1c2d31-3cb0-45d1-a17a-7dd477f911db';
const PAGE_URL = 'https://www.notion.so/Fix-the-footer-2c1c2d313cb045d1a17a7dd477f911db';

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function deps(over: Partial<FireDeps> = {}) {
  const fetch = vi.fn(async () =>
    json(200, {
      type: 'routine_fire',
      claude_code_session_id: 'session_01X',
      claude_code_session_url: 'https://claude.ai/code/session_01X',
    }),
  );
  const readTask = vi.fn(async () => ({ status: CLAUDE_STATUS as string | null, url: PAGE_URL }));
  const d: FireDeps = { url: URL_, token: TOKEN, readTask, fetch: fetch as never, ...over };
  return { d, fetch: (over.fetch as ReturnType<typeof vi.fn>) ?? fetch, readTask };
}

describe('fireTaskRoutine', () => {
  it('fires once with the documented request and returns the session', async () => {
    const { d, fetch, readTask } = deps();
    const r = await fireTaskRoutine(d, PAGE);
    expect(r).toEqual({
      outcome: 'started',
      sessionId: 'session_01X',
      sessionUrl: 'https://claude.ai/code/session_01X',
    });
    expect(readTask).toHaveBeenCalledWith(PAGE);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(URL_);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      Authorization: `Bearer ${TOKEN}`,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      text: `Notion task ${PAGE_URL} (page id ${PAGE}) was assigned to Claude.`,
    });
    expect(fireText(PAGE_URL, PAGE)).toContain(PAGE);
  });

  it('sends nothing when Undo was used before the window closed', async () => {
    const { d, fetch, readTask } = deps();
    const undo = vi.fn();
    const fired: Promise<unknown>[] = [];
    const step = settleOnce(undo, () => fired.push(fireTaskRoutine(d, PAGE)));
    step.run(); // Undo pressed
    step.settle(); // the toast closes afterwards
    await Promise.all(fired);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(fired).toHaveLength(0);
    expect(readTask).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fires once when the Undo window closes unused, even if closed twice', async () => {
    const { d, fetch } = deps();
    const fired: Promise<unknown>[] = [];
    const step = settleOnce(vi.fn(), () => fired.push(fireTaskRoutine(d, PAGE)));
    step.settle(); // timed out
    step.settle(); // and dismissed
    step.run(); // a late Undo is ignored
    await Promise.all(fired);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when Notion no longer says "Assign to Claude"', async () => {
    const { d, fetch } = deps({
      readTask: vi.fn(async () => ({ status: 'In progress', url: PAGE_URL })),
    });
    expect(await fireTaskRoutine(d, PAGE)).toEqual({ outcome: 'skipped', status: 'In progress' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends nothing when Notion cannot be read', async () => {
    const { d, fetch } = deps({ readTask: vi.fn(async () => Promise.reject(new Error('down'))) });
    const r = await fireTaskRoutine(d, PAGE);
    expect(r.outcome).toBe('failed');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports a 429 with Retry-After and does not retry', async () => {
    const fetch = vi.fn(async () =>
      json(
        429,
        { type: 'error', error: { type: 'rate_limit_error', message: 'limit' } },
        { 'Retry-After': '600' },
      ),
    );
    const { d } = deps({ fetch: fetch as never });
    const r = await fireTaskRoutine(d, PAGE);
    expect(r).toEqual({
      outcome: 'failed',
      error: 'the routine hit its hourly limit',
      retryAfter: 600,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('reports other API errors with their message, once', async () => {
    const fetch = vi.fn(async () =>
      json(401, { type: 'error', error: { type: 'authentication_error', message: 'bad token' } }),
    );
    const { d } = deps({ fetch: fetch as never });
    expect(await fireTaskRoutine(d, PAGE)).toEqual({ outcome: 'failed', error: 'bad token' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not retry a network failure', async () => {
    const fetch = vi.fn(async () => Promise.reject(new TypeError('fetch failed')));
    const { d } = deps({ fetch: fetch as never });
    const r = await fireTaskRoutine(d, PAGE);
    expect(r.outcome).toBe('failed');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no URL', { url: null }],
    ['no token', { token: null }],
    ['a URL that is not the routines endpoint', { url: 'https://example.com/fire' }],
  ])('is not configured with %s, and calls nothing', async (_name, over) => {
    const { d, fetch, readTask } = deps(over as Partial<FireDeps>);
    expect(await fireTaskRoutine(d, PAGE)).toEqual({ outcome: 'not-configured' });
    expect(readTask).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('routine settings validation', () => {
  it('accepts only the routines fire URL', () => {
    expect(validRoutineUrl(URL_)).toBe(true);
    expect(validRoutineUrl(` ${URL_} `)).toBe(true);
    expect(validRoutineUrl('http://api.anthropic.com/v1/claude_code/routines/trig_1/fire')).toBe(
      false,
    );
    expect(
      validRoutineUrl('https://api.anthropic.com.evil.dev/v1/claude_code/routines/x/fire'),
    ).toBe(false);
  });

  it('accepts only per-routine tokens', () => {
    expect(validRoutineToken(TOKEN)).toBe(true);
    expect(validRoutineToken('sk-ant-api03-abc')).toBe(false);
  });
});
