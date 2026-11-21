/**
 * The page a provider redirects the person's browser back to.
 *
 * Constant by design: it posts the outcome to whatever opened it and
 * otherwise navigates back into the app. There is no caller-supplied return
 * URL anywhere in this flow, which is what stops it being an open redirect
 * with a credential in the query string.
 */
export const callbackPage = (ok: boolean, detail: string, adminOrigin: string | null = null, trello = false): string => `<!doctype html>
<html><head><meta charset="utf-8"><title>Connection</title></head>
<body style="font:14px system-ui;padding:2rem">
<p id="m">${ok ? 'Connected. You can close this window.' : escapeHtml(detail)}</p>
<script>
  var adminOrigin = ${JSON.stringify(adminOrigin).replace(/</g, '\\u003c')}
  var done = function (ok) {
    if (!adminOrigin) return
    try {
      window.opener && window.opener.postMessage(
        { source: 'nessie-board-source', ok: ok },
        adminOrigin,
      )
    } catch (error) { /* opener gone: the redirect below is the fallback */ }
    if (!window.opener) window.location.replace(adminOrigin + '/settings/accounts?tab=tickets')
  }
  if (${trello ? 'true' : 'false'}) {
    var state = new URLSearchParams(window.location.search).get('state')
    var token = new URLSearchParams(window.location.hash.slice(1)).get('token')
    history.replaceState(null, '', window.location.pathname)
    var fail = function () {
      document.getElementById('m').textContent = 'Connection could not be completed.'
      done(false)
    }
    if (state && token && adminOrigin && window.opener) {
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
          fetch('/api/board-sources/connections/trello/redeem', {
            method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ state: state, token: token, proof: proof })
          }).then(function (response) {
            if (!response.ok) return fail()
            document.getElementById('m').textContent = 'Connected. You can close this window.'
            done(true)
          }).catch(fail)
        }
        window.addEventListener('message', confirmed)
        window.opener.postMessage({ source: 'nessie-board-confirm', challenge: challenge }, adminOrigin)
      }).catch(fail)
    } else fail()
  } else {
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
