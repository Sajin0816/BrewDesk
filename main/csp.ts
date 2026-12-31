import { Request } from 'express';
import { postHogConnectOrigin } from './services/posthog-config';

/** Matches a safe Host header to prevent directive smuggling. */
const SAFE_HOST = /^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::\d{1,5})?$/;

/** Builds CSP header, allowing LAN devices to connect via connect-src. */
export function buildCspHeader(req: Request): string {
  const host = req.get('Host');
  const isDevFrontend = Boolean(process.env.BREWDESK_DEV_FRONTEND_URL);
  const pageSrc =
    host && SAFE_HOST.test(host) ? `'self' http://${host} ws://${host} wss://${host}` : "'self'";
  const devConnect = isDevFrontend
    ? ' http://127.0.0.1:3000 ws://127.0.0.1:3000 http://localhost:3000 ws://localhost:3000'
    : '';
  const postHogOrigin = postHogConnectOrigin();
  const connectSrc = (postHogOrigin ? `${pageSrc} ${postHogOrigin}` : pageSrc) + devConnect;
  const scriptSrc = isDevFrontend
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'";
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "frame-ancestors 'none'",
  ].join('; ');
}
