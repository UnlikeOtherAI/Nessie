import { createHmac, timingSafeEqual } from 'node:crypto'

const safeStringEqual = (left: unknown, right: string): boolean => {
  if (typeof left !== 'string') return false
  const leftBuf = Buffer.from(left, 'utf8')
  const rightBuf = Buffer.from(right, 'utf8')
  return leftBuf.length === rightBuf.length && timingSafeEqual(leftBuf, rightBuf)
}

// During issuer rollout the previous response has no binding and uses the
// exact domain hash as client_id. Never fall back if a binding was supplied.
export function matchesUoaClient(
  claims: Record<string, unknown>,
  domainHash: string,
): boolean {
  const id = claims.client_id
  if (claims.client_binding === undefined) return safeStringEqual(id, domainHash)
  if (typeof id !== 'string' || !id.trim() || safeStringEqual(id, domainHash)) return false
  const expected = createHmac('sha256', domainHash)
    .update('uoa:access-client:v1:' + id).digest('hex')
  return safeStringEqual(claims.client_binding, expected)
}
