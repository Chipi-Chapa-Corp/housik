import * as env from '$app/env/private';
import { db } from './db';
import { amountInput, convertInput } from './exchange-rates';
import { clearFoodImage, removeFoodImageFiles, saveFoodImage } from './food-images';
import { startHousikMcpHttpServer } from './mcp-core';
import { deleteReceipt, receiptFile } from './receipts';
import { resolveMapLocationUrl } from './trip-location';
import { createWeatherStore } from './weather';

let started = false;

export function startMcpServer() {
  if (started) return;
  const rawPort = (env.MCP_PORT || '').trim();
  if (!rawPort) return;
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid MCP_PORT: ${rawPort}`);
  }
  const host = (env.MCP_HOST || '127.0.0.1').trim();
  const getWeather = createWeatherStore(db, env.FORECAST_URL, env.WEATHER_ARCHIVE_URL);
  started = true;
  void startHousikMcpHttpServer(
    {
      db,
      amountInput,
      convertInput,
      readReceiptFile: receiptFile,
      deleteReceipt,
      saveFoodImage,
      clearFoodImage,
      removeFoodImages: removeFoodImageFiles,
      resolveMapLocationUrl,
      getWeather
    },
    { host, port }
  ).then(
    ({ server, port: boundPort }) => {
      server.unref();
      const shutdown = () => {
        server.close();
        server.closeAllConnections();
      };
      process.once('sveltekit:shutdown', shutdown);
      process.once('SIGTERM', shutdown);
      process.once('SIGINT', shutdown);
      console.info('housik_mcp_started', JSON.stringify({ host, port: boundPort }));
    },
    (cause) => {
      started = false;
      console.error('housik_mcp_failed_to_start', cause);
    }
  );
}
