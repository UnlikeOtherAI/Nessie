export class PublicObjectKeyError extends Error {
  constructor(readonly publicKey: string) {
    super(`A public object key must sit under public/ and name its organisation: ${publicKey}`)
    this.name = 'PublicObjectKeyError'
  }
}

/** Long-lived on purpose: a key names immutable attachment bytes, and an unpublished one is gone anyway. */
export const PUBLIC_OBJECT_CACHE_CONTROL = 'public, max-age=86400'

const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/

/**
 * `public/<…>/<organizationId>/<…>`: the prefix the store opens, no empty,
 * dot-led or traversing segment, and the organisation as one whole segment so
 * one organisation can never publish over — or unpublish — another's object.
 */
export const assertPublicObjectKey = (publicKey: string, organizationId: string): void => {
  const segments = publicKey.split('/')
  if (segments[0] !== 'public' || segments.length < 3
    || !segments.slice(1).every((segment) => SEGMENT.test(segment))
    || !segments.slice(1, -1).includes(organizationId)) {
    throw new PublicObjectKeyError(publicKey)
  }
}


