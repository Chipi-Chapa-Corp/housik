import * as env from '$app/env/private';
import { dirname, join, resolve } from 'node:path';
import { db } from './db';
import { foodImageStorage } from './food-image-files';
import { enrichReceiptProducts, pruneUnusedImages } from './product-image-search';
import type { ReceiptProduct } from '../receipts';

const files = foodImageStorage(
  join(dirname(resolve(env.DATABASE_PATH || './data/housik.sqlite')), 'expense-images')
);

export const checkExpenseImageStorage = () => files.check();

export const readExpenseImage = (imageId: string) => files.read(imageId);

export function enrichScannedProducts(
  products: ReceiptProduct[],
  signal?: AbortSignal
): Promise<ReceiptProduct[]> {
  return enrichReceiptProducts(db, files, products, {
    baseUrl: env.SEARXNG_URL,
    signal
  });
}

export function expenseImageAllowedInTrip(tripId: string, imageId: string): boolean {
  if (db.prepare('SELECT 1 FROM expenses WHERE trip_id=? AND image=? LIMIT 1').get(tripId, imageId))
    return true;
  const drafts = db.prepare('SELECT items FROM receipt_drafts WHERE trip_id=?').all(tripId) as {
    items: string;
  }[];
  for (const draft of drafts) {
    try {
      const items = JSON.parse(draft.items) as { image?: string }[];
      if (items.some((item) => item?.image === imageId)) return true;
    } catch {
      // Ignore malformed draft payloads.
    }
  }
  return false;
}

export async function clearExpenseImage(tripId: string, expenseId: string) {
  const row = db
    .prepare('SELECT image FROM expenses WHERE id=? AND trip_id=?')
    .get(expenseId, tripId) as { image: string } | undefined;
  if (!row) throw new Error('Expense not found.');
  db.prepare("UPDATE expenses SET image='' WHERE id=? AND trip_id=?").run(expenseId, tripId);
  if (row.image) await pruneUnusedImages(db, files, [row.image]);
}

export async function removeExpenseImageFiles(ids: string[]) {
  await pruneUnusedImages(db, files, ids);
}
