import { building } from '$app/env';
import type { ServerInit } from '@sveltejs/kit/hooks';
import { startRateRefresh } from '#lib/server/exchange-rates.ts';
import { checkReceiptStorage } from '#lib/server/receipts.ts';
import { checkPlacePhotoStorage } from '#lib/server/place-photos.ts';
import { checkFoodImageStorage } from '#lib/server/food-images.ts';
import { checkExpenseImageStorage } from '#lib/server/expense-images.ts';
import { startMcpServer } from '#lib/server/mcp.ts';

export const init: ServerInit = () => {
  if (!building) {
    checkReceiptStorage();
    checkPlacePhotoStorage();
    checkFoodImageStorage();
    checkExpenseImageStorage();
    startRateRefresh();
    startMcpServer();
  }
};
