import sharp from 'sharp';
import { receiptStorage } from './receipt-storage.ts';

export const MAX_FOOD_IMAGE_BYTES = 5 * 1024 * 1024;
const FOOD_IMAGE_SIZE = 256;

export class FoodImageError extends Error {}

export async function prepareFoodImage(input: Buffer): Promise<Buffer> {
  if (!input.length || input.length > MAX_FOOD_IMAGE_BYTES)
    throw new FoodImageError('Choose an image up to 5 MB.');
  try {
    const image = sharp(input, { limitInputPixels: 32_000_000, failOn: 'warning' });
    const metadata = await image.metadata();
    if (!['jpeg', 'png', 'webp', 'heif', 'tiff', 'gif'].includes(metadata.format ?? ''))
      throw new Error('Unsupported image format.');
    return await image
      .autoOrient()
      .resize({
        width: FOOD_IMAGE_SIZE,
        height: FOOD_IMAGE_SIZE,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: 88, alphaQuality: 100 })
      .toBuffer();
  } catch (cause) {
    if (cause instanceof FoodImageError) throw cause;
    throw new FoodImageError('Choose a valid PNG, WebP, JPEG, or GIF image.');
  }
}

export function foodImageStorage(directory: string) {
  return receiptStorage(directory, MAX_FOOD_IMAGE_BYTES);
}
