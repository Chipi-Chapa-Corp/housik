import { error } from '@sveltejs/kit';
import { requireSession } from '#lib/server/auth.ts';
import { db } from '#lib/server/db.ts';
import { readFoodImage } from '#lib/server/food-images.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  const session = requireSession(event);
  const exists = db
    .prepare('SELECT 1 FROM shopping_items WHERE trip_id=? AND image=? LIMIT 1')
    .get(session.trip_id, event.params.image);
  if (!exists) error(404, 'Image not found.');
  try {
    return new Response(new Uint8Array(await readFoodImage(event.params.image)), {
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
