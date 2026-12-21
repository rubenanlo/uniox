/** One Claude call with the user's own key (stored in Vault, see the `ai` function). */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';

export const MODEL = () => Deno.env.get('AI_MODEL') ?? 'claude-opus-4-8';

/** Thrown when the user has not added a key yet; the phone shows it as is. */
export const NO_KEY = 'Add your Anthropic key in Settings to use AI.';

export async function userKey(db: SupabaseClient, userId: string): Promise<string> {
  const { data, error } = await db.rpc('get_ai_key', { p_user: userId });
  if (error) throw new Error(error.message);
  if (!data) throw new Error(NO_KEY);
  return data as string;
}

export async function claude(
  key: string,
  system: string,
  messages: { role: 'user' | 'assistant'; content: string }[],
  maxTokens = 800,
): Promise<string> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL(), max_tokens: maxTokens, system, messages }),
  });
  if (res.status === 401) throw new Error('Anthropic rejected your key. Update it in Settings.');
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return (data.content ?? [])
    .filter((c: { type: string }) => c.type === 'text')
    .map((c: { text: string }) => c.text)
    .join('')
    .trim();
}

export function parseJson<T>(s: string): T | null {
  const m = s.match(/\{[\s\S]*\}/);
  try {
    return m ? (JSON.parse(m[0]) as T) : null;
  } catch {
    return null;
  }
}
