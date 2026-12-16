import { toast } from 'sonner';
import type { RoutineFireResult } from '@app/shared';
import { api } from './api';

/** "in 12 min" from a 429's Retry-After seconds. */
function wait(seconds?: number): string {
  if (!seconds) return '';
  const min = Math.ceil(seconds / 60);
  return min <= 1 ? ' Try again in a minute.' : ` Try again in ${min} min.`;
}

/**
 * Start the Claude routine for a task that was just assigned to Claude, once
 * its Undo window closed. The main process re-checks Notion and sends at most
 * one request; failures are never retried on their own, only from Retry.
 */
export async function startClaudeRoutine(
  pageId: string,
  onStarted?: (sessionUrl: string) => void,
): Promise<RoutineFireResult> {
  const r: RoutineFireResult = await api
    .command('claude-routine:fire', { pageId })
    .catch((err: unknown) => ({
      outcome: 'failed' as const,
      error: err instanceof Error ? err.message : 'Uniox could not reach its main process',
    }));
  switch (r.outcome) {
    case 'started':
      onStarted?.(r.sessionUrl);
      toast('Claude started on the task', {
        action: r.sessionUrl
          ? { label: 'Open session', onClick: () => window.open(r.sessionUrl, '_blank') }
          : undefined,
      });
      break;
    case 'not-configured':
      toast('Assigned to Claude. The Claude routine trigger isn’t set up, so no run started.', {
        description: 'Add the routine URL and token in Settings → Integrations.',
      });
      break;
    case 'failed':
      toast.error(`Claude couldn’t be started: ${r.error}.${wait(r.retryAfter)}`, {
        duration: 20_000,
        action: { label: 'Retry', onClick: () => void startClaudeRoutine(pageId, onStarted) },
      });
      break;
    case 'skipped':
      // Moved off "Assign to Claude" meanwhile (in Uniox or in Notion): nothing to start.
      break;
  }
  return r;
}
