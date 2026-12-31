import type { Expense } from './types';

export const maxReceipts = 10;
export const receiptScanConcurrency = 5;
export const maxReceiptBytes = 10 * 1024 * 1024;
export const expenseImageUrl = (tripId: string, imageId: string | null | undefined) =>
  imageId ? `/trip/${tripId}/expense-image/${imageId}` : '';
export function distinctOriginalTitle(title: string, original?: string): string {
  const clean = original?.trim() ?? '';
  if (!clean) return '';
  return clean.toLowerCase() === title.trim().toLowerCase() ? '' : clean;
}
export type ReceiptProduct = {
  title: string;
  original_title?: string;
  search_query?: string | null;
  image?: string;
  amount: number;
  currency: string;
};
export type ReceiptReviewItem = {
  title: string;
  original_title?: string;
  image?: string;
  amount: string;
  currency?: string;
  date?: string;
  members?: string[];
  tag_ids?: string[];
};
export type ReceiptReview = {
  draft: string;
  payer?: string;
  date: string;
  members: string[];
  tag_ids?: string[];
  kind?: Expense['kind'];
  items: ReceiptReviewItem[];
};
