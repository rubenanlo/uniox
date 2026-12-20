import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Sends a crash to the server log: a GET the API refuses, but whose URL (with
 * the message) lands in the Supabase request logs, so a white screen on the
 * phone can be read from the server without a table or a migration.
 */
export function reportCrash(message: string, stack = '') {
  try {
    const base = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
    if (!base || !key) return;
    const q = new URLSearchParams({
      m: message.slice(0, 300),
      s: stack.slice(0, 900),
      r: location.hash.slice(0, 60),
    });
    void fetch(`${base}/rest/v1/rpc/client_crash?${q}`, { headers: { apikey: key } }).catch(() => {});
  } catch {
    /* never let the report itself crash */
  }
}

/** What shows instead of a blank page when the app crashes. */
export function CrashView({ error }: { error: Error }) {
  return (
    <div className="crash" role="alert">
      <h1>Uniox hit a problem</h1>
      <p>Something on this screen failed to load. Your mail is safe.</p>
      <pre>{error.message || String(error)}</pre>
      <button
        type="button"
        onClick={() => {
          history.replaceState(null, '', '#/home');
          location.reload();
        }}
      >
        Reload
      </button>
    </div>
  );
}

/** Catches a render crash anywhere below it, so the app shows the error and a Reload button. */
export class CrashBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportCrash(error.message || String(error), `${error.stack ?? ''}\n${info.componentStack ?? ''}`);
  }

  render() {
    return this.state.error ? <CrashView error={this.state.error} /> : this.props.children;
  }
}
