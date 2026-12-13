import { error } from '@sveltejs/kit';
import * as env from '$app/env/private';
import { getSession } from '#lib/server/auth.ts';
import { avatarDirectory, readAvatarFile } from '#lib/server/avatars.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => {
  if (!getSession(event)) error(401, 'Sign in required.');
  const bytes = readAvatarFile(avatarDirectory(env.DATABASE_PATH), event.params.user);
  if (!bytes) error(404, 'Avatar not found.');
  const versioned = event.url.searchParams.has('v');
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': versioned ? 'private, max-age=31536000, immutable' : 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff'
    }
  });
};
