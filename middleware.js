import { next } from '@vercel/functions';
import {
  accessMode, cookieHeader, issueToken, sessionFromRequest
} from './lib/auth.js';

export const config = { runtime: 'nodejs' };

const publicPaths = new Set([
  '/login.html',
  '/api/auth/login',
  '/api/auth/logout',
  // Only the cron handler can authorize its separate CRON_SECRET; no session cookie is required.
  '/api/cron/cleanup',
  '/favicon.svg',
  '/manifest.webmanifest'
]);

export default function middleware(request) {
  const url = new URL(request.url);
  const path = url.pathname;

  // Vercel analytics and infrastructure must remain reachable.
  if (path.startsWith('/_vercel/')) return next();

  const mode = accessMode();
  if (mode === 'disabled') return next();
  if (mode === 'invalid') {
    return new Response('CommonTime access needs to be configured in Vercel.', {
      status: 503, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }

  const session = sessionFromRequest(request);
  if (publicPaths.has(path)) {
    if (path === '/login.html' && session && request.method === 'GET') {
      return Response.redirect(new URL('/', request.url), 302);
    }
    return next();
  }

  if (!session) {
    if (path.startsWith('/api/')) {
      return Response.json({ error: 'Passphrase required.' }, {
        status: 401, headers: { 'Cache-Control': 'no-store' }
      });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Passphrase required.', { status: 401, headers: { 'Cache-Control': 'no-store' } });
    }
    const destination = new URL('/login.html', request.url);
    const returnTo = url.pathname + url.search;
    destination.searchParams.set('next', returnTo);
    return Response.redirect(destination, 302);
  }

  // Renew a 90-day session on return visits (at most once per day per browser).
  // No database access or secret is sent to the browser.
  if (session.renew) {
    return next({ headers: { 'Set-Cookie': cookieHeader(issueToken()) } });
  }
  return next();
}
