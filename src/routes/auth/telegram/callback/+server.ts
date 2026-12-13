import { redirect } from '@sveltejs/kit';
import { signInWithTelegram } from '#lib/server/auth.ts';
import { telegramOAuth } from '#lib/server/telegram.ts';
import { TelegramAuthError } from '#lib/server/telegram-auth.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async (event) => {
  const browserToken = event.cookies.get('housik-tg-oauth') || '';
  event.cookies.delete('housik-tg-oauth', { path: '/auth/telegram' });
  event.setHeaders({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });

  let result: { profile: { telegramId: string; name: string }; nextPath: string };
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

  signInWithTelegram(event, result.profile);
  redirect(303, result.nextPath);
};
