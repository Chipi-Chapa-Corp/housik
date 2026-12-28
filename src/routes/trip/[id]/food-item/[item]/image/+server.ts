import { error, isHttpError, json } from '@sveltejs/kit';
import { requireSession } from '#lib/server/auth.ts';
import {
  clearFoodImage,
  FoodImageError,
  MAX_FOOD_IMAGE_BYTES,
  saveFoodImage
} from '#lib/server/food-images.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
  const session = requireSession(event);
  if (!session.member_id) error(403, 'Trip membership required.');
  if (event.request.headers.get('origin') !== event.url.origin) error(403, 'Invalid origin.');
  if (Number(event.request.headers.get('content-length') || 0) > MAX_FOOD_IMAGE_BYTES + 256 * 1024)
    return json({ error: 'Choose an image up to 5 MB.' }, { status: 413 });
  try {
    const form = await event.request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) throw new FoodImageError('Choose an image.');
    if (!file.size || file.size > MAX_FOOD_IMAGE_BYTES)
      throw new FoodImageError('Choose an image up to 5 MB.');
    const bytes = Buffer.from(await file.arrayBuffer());
    return json(await saveFoodImage(session.trip_id, event.params.item, bytes), { status: 201 });
  } catch (cause) {
    if (isHttpError(cause)) throw cause;
    if (cause instanceof Error && cause.message === 'Item not found.')
      return json({ error: cause.message }, { status: 404 });
    if (!(cause instanceof FoodImageError)) console.error('Food image upload failed:', cause);
    return json(
      {
        error:
          cause instanceof FoodImageError ? cause.message : 'Could not save the image. Try again.'
      },
      { status: cause instanceof FoodImageError ? 400 : 500 }
    );
  }
};

export const DELETE: RequestHandler = async (event) => {
  const session = requireSession(event);
  if (!session.member_id) error(403, 'Trip membership required.');
  if (event.request.headers.get('origin') !== event.url.origin) error(403, 'Invalid origin.');
  try {
    await clearFoodImage(session.trip_id, event.params.item);
    return json({ success: true });
  } catch (cause) {
    if (cause instanceof Error && cause.message === 'Item not found.')
      return json({ error: cause.message }, { status: 404 });
    throw cause;
  }
};
