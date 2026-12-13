import * as env from '$app/env/private';
import { db } from './db';
import { createTelegramOAuth } from './telegram-auth';

export const telegramOAuth = createTelegramOAuth({
  db,
  clientId: env.TELEGRAM_CLIENT_ID,
  clientSecret: env.TELEGRAM_CLIENT_SECRET,
  authUrl: env.TELEGRAM_OAUTH_AUTH_URL,
  tokenUrl: env.TELEGRAM_OAUTH_TOKEN_URL,
  jwksUrl: env.TELEGRAM_OAUTH_JWKS_URL,
  issuer: env.TELEGRAM_OAUTH_ISSUER
});
