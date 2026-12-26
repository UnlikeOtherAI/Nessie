import { createHash } from 'node:crypto'
import type { NativeCommsReturn } from '@nessie/schemas'
import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'

const CALLBACK_PAGE_STYLE = 'body{font:14px system-ui;padding:2rem}'
const CALLBACK_STYLE_HASH = createHash('sha256').update(CALLBACK_PAGE_STYLE).digest('base64')

/** Compute a strict CSP header pinning the exact inline style and script of a callback HTML document. */
export const callbackPageCsp = (html: string): string => {
  const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html)
  const scriptHash = scriptMatch?.[1] !== undefined
    ? createHash('sha256').update(scriptMatch[1]).digest('base64')
    : null
  const scriptSrc = scriptHash ? `'sha256-${scriptHash}'` : "'none'"
  return [
    "default-src 'none'",
    `style-src 'sha256-${CALLBACK_STYLE_HASH}'`,
    `script-src ${scriptSrc}`,
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/** The installed app's own return address, carrying the state value it started the flow with. */
export const appReturnUrl = (target: NativeCommsReturn): string =>
  `${nativeConsentCallbackUrl(target.app)}?${new URLSearchParams({ state: target.state })}`

/**
 * Return to the approved admin address and application path captured at start.
 * An older popup can still confirm a pending grant with its original opener.
 */
export const callbackPage = (ok: boolean, detail: string, adminOrigin: string | null = null,
  trello = false, returnPath = '/settings/accounts?tab=tickets', redirectFlow = false,
  appReturn: string | null = null): string => `<!doctype html>
<html><head><meta charset="utf-8"><title>Connection</title><style>${CALLBACK_PAGE_STYLE}</style></head>
<body>
<p id="m">${ok ? 'Connected. You can close this window.' : escapeHtml(detail)}</p>
<script>
  var adminOrigin = ${JSON.stringify(adminOrigin).replace(/</g, '\\u003c')}
  var opener = ${redirectFlow ? 'null' : 'window.opener'}
  var appReturn = ${JSON.stringify(appReturn).replace(/</g, '\\u003c')}
  var done = function (ok) {
    if (appReturn) {
      window.location.replace(appReturn + (ok ? '&connected=trello' : '&error=connect_failed&provider=trello'))
      return
    }
    if (!adminOrigin) return
    try {
      opener && opener.postMessage(
        { source: 'nessie-board-source', ok: ok },
        adminOrigin,
      )
    } catch (error) { /* opener gone: the redirect below is the fallback */ }
    if (!opener && ok) window.location.replace(adminOrigin + ${JSON.stringify(returnPath).replace(/</g, '\\u003c')})
  }
  if (${trello ? 'true' : 'false'}) {
    var state = new URLSearchParams(window.location.search).get('state')
    var token = new URLSearchParams(window.location.hash.slice(1)).get('token')
    history.replaceState(null, '', window.location.pathname)
    var fail = function () {
      document.getElementById('m').textContent = 'Connection could not be completed.'
      done(false)
    }
    var redeem = function (proof) {
      return fetch('/api/v1/tasks/board-sources/connections/trello/redeem', {
        method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: state, token: token, proof: proof })
      }).then(function (response) {
        if (!response.ok) return fail()
        document.getElementById('m').textContent = 'Connected. You can close this window.'
        done(true)
      }).catch(fail)
    }
    if (state && token && adminOrigin && opener) {
      var hex = function (bytes) {
        return Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0') }).join('')
      }
      var proof = hex(crypto.getRandomValues(new Uint8Array(32)))
      crypto.subtle.digest('SHA-256', new TextEncoder().encode(proof)).then(function (bytes) {
        var challenge = hex(new Uint8Array(bytes))
        function confirmed(event) {
          if (event.origin !== adminOrigin || event.source !== window.opener ||
              event.data?.source !== 'nessie-board-confirmed' || event.data.challenge !== challenge) return
          window.removeEventListener('message', confirmed)
          if (!event.data.ok) return fail()
          redeem(proof)
        }
        window.addEventListener('message', confirmed)
        window.opener.postMessage({ source: 'nessie-board-confirm', challenge: challenge }, adminOrigin)
      }).catch(fail)
    } else if (state && token && adminOrigin) {
      try {
        var grant = JSON.parse(sessionStorage.getItem('nessie.board.trello.return') || 'null')
        if (grant && grant.state === state) {
          sessionStorage.removeItem('nessie.board.trello.return')
          redeem(grant.proof)
        } else fail()
      } catch (error) { fail() }
    } else fail()
  } else {
    if (window.location.search || window.location.hash) history.replaceState(null, '', window.location.pathname)
    done(${ok ? 'true' : 'false'})
  }
</script>
</body></html>`

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
