import { defineEnvVars } from '@sveltejs/kit/env';
export const variables = defineEnvVars({
  DATABASE_PATH: { schema: (value: string | undefined) => value || './data/housik.sqlite' },
  UPLOAD_DIR: { schema: (value: string | undefined) => value || './data/receipts' },
  EXCHANGE_RATE_URL: {
    schema: (value: string | undefined) => value || 'https://api.frankfurter.dev/v2/rate/EUR/CZK'
  },
  FORECAST_URL: {
    schema: (value: string | undefined) => value || 'https://api.open-meteo.com/v1/forecast'
  },
  WEATHER_ARCHIVE_URL: {
    schema: (value: string | undefined) => value || 'https://archive-api.open-meteo.com/v1/archive'
  },
  GOOGLE_PHOTOS_CLIENT_ID: { schema: (value: string | undefined) => value || '' },
  GOOGLE_PHOTOS_CLIENT_SECRET: { schema: (value: string | undefined) => value || '' },
  TELEGRAM_CLIENT_ID: { schema: (value: string | undefined) => value || '' },
  TELEGRAM_CLIENT_SECRET: { schema: (value: string | undefined) => value || '' },
  TELEGRAM_OAUTH_AUTH_URL: {
    schema: (value: string | undefined) => value || 'https://oauth.telegram.org/auth'
  },
  TELEGRAM_OAUTH_TOKEN_URL: {
    schema: (value: string | undefined) => value || 'https://oauth.telegram.org/token'
  },
  TELEGRAM_OAUTH_JWKS_URL: {
    schema: (value: string | undefined) =>
      value || 'https://oauth.telegram.org/.well-known/jwks.json'
  },
  TELEGRAM_OAUTH_ISSUER: {
    schema: (value: string | undefined) => value || 'https://oauth.telegram.org'
  },
  OPENAI_API_KEY: { schema: (value: string | undefined) => value || '' },
  OPENAI_REASONING_EFFORT: { schema: (value: string | undefined) => value ?? 'low' },
  RECEIPT_OPENAI_MODEL: { schema: (value: string | undefined) => value || 'gpt-6.2-sol' },
  RECEIPT_OPENAI_REASONING_EFFORT: { schema: (value: string | undefined) => value ?? 'high' },
  OPENAI_INPUT_USD_PER_MILLION: { schema: (value: string | undefined) => value || '' },
  OPENAI_CACHED_INPUT_USD_PER_MILLION: { schema: (value: string | undefined) => value || '' },
  OPENAI_CACHE_WRITE_USD_PER_MILLION: { schema: (value: string | undefined) => value || '' },
  OPENAI_OUTPUT_USD_PER_MILLION: { schema: (value: string | undefined) => value || '' },
  OPENAI_RESPONSES_URL: {
    schema: (value: string | undefined) => value || 'https://api.openai.com/v1/responses'
  },
  OPENAI_MODEL: { schema: (value: string | undefined) => value || 'gpt-6.1-sol' },
  SEARXNG_URL: { schema: (value: string | undefined) => value || '' },
  MCP_HOST: { schema: (value: string | undefined) => value || '127.0.0.1' },
  MCP_PORT: { schema: (value: string | undefined) => value || '' }
});
