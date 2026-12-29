import { error } from '@sveltejs/kit';
import { requireSession } from '#lib/server/auth.ts';
import { expenseImageAllowedInTrip, readExpenseImage } from '#lib/server/expense-images.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  const session = requireSession(event);
  if (!expenseImageAllowedInTrip(session.trip_id, event.params.image))
    error(404, 'Image not found.');
  try {
    return new Response(new Uint8Array(await readExpenseImage(event.params.image)), {
      headers: {
        'Content-Type': 'image/webp',
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cross-Origin-Resource-Policy': 'same-origin'
      }
    });
  } catch {
    error(404, 'Image file not found.');
  }
};
export const HEAD = GET;
