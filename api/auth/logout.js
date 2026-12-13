import { clearCookieHeader, rejectCrossOrigin } from '../../lib/auth.js';

export function POST(request) {
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;
  return Response.json({ ok: true }, {
    headers: { 'Cache-Control': 'no-store', 'Set-Cookie': clearCookieHeader() }
  });
}
