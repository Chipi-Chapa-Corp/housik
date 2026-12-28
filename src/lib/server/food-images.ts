import * as env from '$app/env/private';
import { dirname, join, resolve } from 'node:path';
import { db, id } from './db';
import { foodImageUrl } from '../food';
import { setShoppingItemImage } from './lists';
import {
  FoodImageError,
  MAX_FOOD_IMAGE_BYTES,
  foodImageStorage,
  prepareFoodImage
} from './food-image-files';

export { FoodImageError, MAX_FOOD_IMAGE_BYTES };

const files = foodImageStorage(
  join(dirname(resolve(env.DATABASE_PATH || './data/housik.sqlite')), 'food-images')
);

export const checkFoodImageStorage = () => files.check();

export async function saveFoodImage(
  tripId: string,
  itemId: string,
  input: Buffer
): Promise<{ image: string; url: string }> {
  const prepared = await prepareFoodImage(input);
  const imageId = id();
  await files.put(imageId, prepared);
  let previous = '';
  try {
    previous = setShoppingItemImage(db, tripId, itemId, imageId);
  } catch (cause) {
    await files.remove(imageId).catch(() => {});
    throw cause;
  }
  if (previous) await files.remove(previous).catch(() => {});
  return { image: imageId, url: foodImageUrl(tripId, imageId) };
}

export async function clearFoodImage(tripId: string, itemId: string) {
  const previous = setShoppingItemImage(db, tripId, itemId, '');
  if (previous) await files.remove(previous).catch(() => {});
}

export const readFoodImage = (imageId: string) => files.read(imageId);

export async function removeFoodImageFiles(ids: string[]) {
  await Promise.all(ids.filter(Boolean).map((imageId) => files.remove(imageId).catch(() => {})));
}
