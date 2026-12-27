const cloud = 'https://api.nessie.works'

export function nessieOrigin(value = cloud) {
  const url = new URL(value)
  if (url.username || url.password || url.href !== url.origin + '/'
    || (url.origin !== cloud && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('Expected Nessie Cloud or a literal loopback origin.')
  }
  return url.origin
}

// All CLI HTTP goes to our own API or a literal local development address.
// Even a redirect to another approved address must not carry a credential.
export function nessieHttp(url: URL, timeoutMs: number, session?: string, body?: object): Promise<Response> {
  nessieOrigin(url.origin)
  if (url.username || url.password || (session && !url.pathname.startsWith('/api/'))) {
    throw new Error('Invalid API request.')
  }
  return fetch(url, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
    headers: { ...(session ? { authorization: 'Bearer ' + session, accept: 'application/json' } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
}
