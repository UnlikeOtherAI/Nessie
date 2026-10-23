/** Adapt existing Playwright transport fixtures for native WebViews' real HTTP. */
export const fixtureHttpHandler = (fixture) => async (incoming, outgoing) => {
  const chunks = []
  let size = 0
  try {
    for await (const chunk of incoming) {
      size += chunk.length
      if (size > 1_048_576) throw new Error('Fixture request exceeds 1 MiB')
      chunks.push(chunk)
    }
    const body = Buffer.concat(chunks).toString('utf8')
    const url = new URL(incoming.url, `http://${incoming.headers.host}`).href
    const request = {
      url: () => url,
      method: () => incoming.method ?? 'GET',
      headers: () => incoming.headers,
      postData: () => body || null,
      postDataJSON: () => body ? JSON.parse(body) : null,
    }
    await fixture.respond({
      request: () => request,
      fulfill: async ({ status = 200, json, body: payload = '', contentType, headers = {} }) => {
        outgoing.writeHead(status, {
          'content-type': contentType ?? (json === undefined ? 'text/plain' : 'application/json'),
          'cache-control': 'no-store', ...headers,
        })
        outgoing.end(json === undefined ? payload : JSON.stringify(json))
      },
    }, request)
    if (!outgoing.writableEnded) throw new Error(`Fixture left ${request.method()} ${url} unanswered`)
  } catch (error) {
    if (!outgoing.headersSent) outgoing.writeHead(500, { 'content-type': 'application/json' })
    outgoing.end(JSON.stringify({ error: { code: 'FIXTURE_TRANSPORT_ERROR', message: String(error) } }))
  }
}

/** A ws-compatible server socket; no native component or publisher is replaced. */
export const attachFixtureSocket = (fixture, socket) => fixture.connect({
  send: value => socket.send(value),
  onMessage: callback => socket.on('message', callback),
  onClose: callback => socket.on('close', callback),
})

/** Synthetic session seed, injected before the real SPA entry module executes. */
export const seedFixtureHtml = (html) => html.replace('<head>', `<head><script>
localStorage.setItem('nessie.admin.token','dashboard-eval');
localStorage.setItem('nessie.theme.choice','nebula');
localStorage.setItem('nessie.theme.applied','nebula');
</script>`)
