import { CALLBACK_PAGE_STYLE, cspHash } from './mcp/oauth.js'

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/**
 * The page a person sees when a program's sign-in link cannot be answered by
 * sending them back to that program — an unregistered client, or a redirect
 * address it never registered. Redirecting there is exactly what must not
 * happen, so the explanation stays here.
 *
 * Every message is a server-authored constant; it is escaped anyway, and the
 * page runs no script and loads nothing but its one hashed style.
 */
export const renderAgentAuthorizationErrorPage = (message: string): { csp: string; html: string } => {
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Nessie can’t continue this sign-in</title>
<style>${CALLBACK_PAGE_STYLE}</style></head>
<body><div class="card">
  <h1>Nessie can’t continue this sign-in</h1>
  <p>${escapeHtml(message)}</p>
</div></body>
</html>`
  const csp = [
    "default-src 'none'",
    "script-src 'none'",
    `style-src ${cspHash(CALLBACK_PAGE_STYLE)}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
  return { csp, html }
}
