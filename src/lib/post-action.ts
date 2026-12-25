import { deserialize } from '$app/forms';

export type ActionOutcome =
  { ok: true; data?: Record<string, unknown> } | { ok: false; error: string };

export async function postAction(
  action: string,
  fields: Record<string, string>
): Promise<ActionOutcome> {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  try {
    const response = await fetch(`?/${action}`, {
      method: 'POST',
      body,
      headers: { accept: 'application/json' }
    });
    const result = deserialize(await response.text());
    if (result.type === 'success') return { ok: true, data: result.data };
    if (result.type === 'failure')
      return { ok: false, error: String(result.data?.error || 'Could not save.') };
    return { ok: false, error: 'Could not save.' };
  } catch {
    return { ok: false, error: 'Connection failed. Try again.' };
  }
}
