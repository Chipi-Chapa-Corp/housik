import { redirect } from '@sveltejs/kit';
import * as env from '$app/env/private';
import { signInWithTelegram } from '#lib/server/auth.ts';
import { avatarDirectory, syncUserAvatar } from '#lib/server/avatars.ts';
import { db } from '#lib/server/db.ts';
import { telegramOAuth } from '#lib/server/telegram.ts';
import { TelegramAuthError, type TelegramProfile } from '#lib/server/telegram-auth.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  const browserToken = event.cookies.get('housik-tg-oauth') || '';
  event.cookies.delete('housik-tg-oauth', { path: '/auth/telegram' });
  event.setHeaders({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });

  let result: { profile: TelegramProfile; nextPath: string };
  try {
    result = await telegramOAuth.callback({
      state: event.url.searchParams.get('state') || '',
      browserToken,
      code: event.url.searchParams.get('code') || '',
      oauthError: event.url.searchParams.get('error') || ''
    });
  } catch (cause) {
    const code = cause instanceof TelegramAuthError ? cause.code : 'failed';
    const targetPath = cause instanceof TelegramAuthError ? cause.nextPath : '/';
    const fallback = new URL(targetPath, event.url.origin);
    fallback.searchParams.set('auth_error', code);
    redirect(303, `${fallback.pathname}${fallback.search}`);
  }

  const user = signInWithTelegram(event, result.profile);
  await syncUserAvatar({
    db,
    dir: avatarDirectory(env.DATABASE_PATH),
    userId: user.id,
    pictureUrl: result.profile.picture,
    extraOrigin: env.TELEGRAM_OAUTH_ISSUER
  });
  redirect(303, result.nextPath);
};
