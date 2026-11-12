import { createHash } from 'node:crypto'
import type { OAuthCallbackErrorCode } from './mcp/oauth.js'

export const CALLBACK_PAGE_STYLE = `
  body { font-family: system-ui, sans-serif; display: grid; place-items: center; min-height: 90vh; color: #333; background: #faf9f7; }
  .card { text-align: center; padding: 2rem 3rem; border: 1px solid #e5e1da; border-radius: 12px; background: #fff; }
  h1 { font-size: 1.2rem; margin: 0 0 .5rem; }
  p { margin: 0; color: #666; }
`

/** CSP source expression pinning one inline `<script>`/`<style>` by content. */
export const cspHash = (source: string): string =>
  `'sha256-${createHash('sha256').update(source, 'utf8').digest('base64')}'`

/**
 * The script that tells the opener the flow finished. Both the payload and
 * the target origin are server-authored constants: the payload shape is fixed
 * here, `ok`/`error` come from the RFC 6749 enumeration above, and the target
 * comes from `resolveAdminOrigin`. Nothing on this page is request-derived,
 * which is the property `api/test/mcp-oauth-callback.test.ts` pins.
 */
const buildCallbackScript = (
  payload: { source: 'nessie'; kind: 'mcp-oauth'; ok: boolean; error?: string },
  adminOrigin: string,
): string => `
(function () {
  var message = ${JSON.stringify(payload)};
  var target = ${JSON.stringify(adminOrigin)};
  try {
    if (window.opener) window.opener.postMessage(message, target);
  } catch (e) {}
  window.setTimeout(function () { try { window.close(); } catch (e) {} }, 400);
})();
`


type CallbackOutcome =
  | { ok: true }
  | { ok: false; error: OAuthCallbackErrorCode }

/**
 * Build the page the provider's redirect lands in. Deliberately still a
 * constant page — no redirect back to the SPA, because a caller-supplied
 * return URL is an open-redirect surface this flow does not need.
 *
 * The returned CSP pins the page's only script and style by SHA-256, so even
 * a future regression that interpolated request data could not get it to
 * execute.
 */
export const buildOAuthCallbackPage = (
  outcome: CallbackOutcome,
  adminOrigin: string | null,
  pending = false,
): { html: string; csp: string } => {
  const script = pending ? "window.setTimeout(function () { try { window.close(); } catch (e) {} }, 400);" : adminOrigin
    ? buildCallbackScript(
      outcome.ok
        ? { source: 'nessie', kind: 'mcp-oauth', ok: true }
        : { source: 'nessie', kind: 'mcp-oauth', ok: false, error: outcome.error },
      adminOrigin,
    )
    : null
  const heading = pending ? 'Return to Nessie' : outcome.ok ? 'Sign-in finished ✓' : 'Sign-in didn’t finish'
  const body = outcome.ok
    ? 'Return to Nessie to check whether this app is ready.'
    : 'Nothing was connected. You can close this tab and try again in Nessie.'
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${pending ? 'Nessie' : outcome.ok ? 'Sign-in finished' : 'Sign-in didn’t finish'}</title>
<style>${CALLBACK_PAGE_STYLE}</style></head>
<body><div class="card">
  <h1>${heading}</h1>
  <p>${body}</p>
</div>${script ? `<script>${script}</script>` : ''}</body>
</html>`
  const csp = [
    "default-src 'none'",
    `script-src ${script ? cspHash(script) : "'none'"}`,
    `style-src ${cspHash(CALLBACK_PAGE_STYLE)}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
  return { html, csp }
}
