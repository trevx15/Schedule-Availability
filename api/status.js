import { isCloudReady, json } from '../lib/server.js';

// Viewing both groups is open to anyone with the site address. No accounts or access codes.
export function GET() {
  return json({ mode: isCloudReady() ? 'cloud' : 'local' });
}
