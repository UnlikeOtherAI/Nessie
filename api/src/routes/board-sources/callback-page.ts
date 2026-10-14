/**
 * The page a provider redirects the person's browser back to.
 *
 * Constant by design: it posts the outcome to whatever opened it and
 * otherwise navigates back into the app. There is no caller-supplied return
 * URL anywhere in this flow, which is what stops it being an open redirect
 * with a credential in the query string.
 */
export const callbackPage = (ok: boolean, detail: string, adminOrigin: string | null, attemptState: string): string => `<!doctype html>
<html><head><meta charset="utf-8"><title>Connection</title></head>
<body style="font:14px system-ui;padding:2rem">
<p id="m">${ok ? 'Connected. You can close this window.' : escapeHtml(detail)}</p>
<script>
  var done = function (ok) {
    try {
      ${scriptValue(adminOrigin)} && window.opener && window.opener.postMessage(
        { source: 'nessie-board-source', ok: ok, state: state || ${scriptValue(attemptState)} },
        ${scriptValue(adminOrigin)},
      )
    } catch (error) { /* opener gone: the redirect below is the fallback */ }
    if (!window.opener && ${scriptValue(adminOrigin)}) window.location.replace(${scriptValue(adminOrigin ? adminOrigin + '/settings/accounts?tab=tickets' : '')})
  }
  // Trello answers with the token in the fragment rather than a code, so it is
  // read here and submitted once. Every other provider is already finished by
  // the time this page renders.
  var hash = new URLSearchParams(window.location.hash.slice(1))
  var token = hash.get('token')
  var state = hash.get('state')
  if (token && state) {
    // The popup has no bearer session. Only the exact trusted opener can
    // complete this token exchange through its authenticated API client.
    history.replaceState(null, '', window.location.pathname)
    if (window.opener && ${scriptValue(adminOrigin)}) {
      var onResult = function (event) {
        var data = event.data
        if (event.source !== window.opener || event.origin !== ${scriptValue(adminOrigin)}
          || !data || data.source !== 'nessie-board-source' || data.phase !== 'trello-result'
          || data.state !== state || typeof data.ok !== 'boolean') return
        window.removeEventListener('message', onResult)
        document.getElementById('m').textContent = data.ok
          ? 'Connected. You can close this window.' : 'Trello did not accept that token.'
        if (data.ok) window.close()
      }
      window.addEventListener('message', onResult)
      document.getElementById('m').textContent = 'Connecting…'
      window.opener.postMessage({ source: 'nessie-board-source', phase: 'trello-token', state: state, token: token },
        ${scriptValue(adminOrigin)})
    } else {
      done(false)
    }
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

const scriptValue = (value: unknown): string => JSON.stringify(value).replace(/</g, String.fromCharCode(92) + 'u003c')
