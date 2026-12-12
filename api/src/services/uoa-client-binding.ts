import { createHmac } from 'node:crypto'

// During issuer rollout the previous response has no binding and uses the
// exact domain hash as client_id. Never fall back if a binding was supplied.
export function matchesUoaClient(
  claims: Record<string, unknown>,
  domainHash: string,
): boolean {
  const id = claims.client_id
  if (claims.client_binding === undefined) return id === domainHash
  if (typeof id !== 'string' || !id.trim() || id === domainHash) return false
  return claims.client_binding === createHmac('sha256', domainHash)
    .update('uoa:access-client:v1:' + id).digest('hex')
}
