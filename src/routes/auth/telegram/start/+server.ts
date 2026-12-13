import { redirect } from '@sveltejs/kit';
import { telegramOAuth } from '#lib/server/telegram.ts';
import { sanitizeNextPath, TelegramAuthError } from '#lib/server/telegram-auth.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
  const nextPath = sanitizeNextPath(event.url.searchParams.get('next'));
  event.setHeaders({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });

  let url: string;
  let browserToken: string;
  try {
    ({ url, browserToken } = telegramOAuth.start(event.url.origin, nextPath));
  } catch (cause) {
    const code = cause instanceof TelegramAuthError ? cause.code : 'failed';
    const fallback = new URL(nextPath, event.url.origin);
    fallback.searchParams.set('auth_error', code);
    redirect(303, `${fallback.pathname}${fallback.search}`);
  }

  event.cookies.set('housik-tg-oauth', browserToken, {
    path: '/auth/telegram',
    httpOnly: true,
    sameSite: 'lax',
    secure: event.url.protocol === 'https:',
    maxAge: 600
  });

  redirect(303, url, { external: [new URL(url).origin] });
};
