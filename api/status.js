import { isCloudReady, json } from '../lib/server.js';
import { requireAccess } from '../lib/auth.js';

// Viewing all three groups is open to anyone with the site address. No accounts or access codes.
export function GET(request) {
  const authError = requireAccess(request);
  if (authError) return authError;
  return json({ mode: isCloudReady() ? 'cloud' : 'local' });
}
