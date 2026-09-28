import { createHmac, timingSafeEqual } from 'node:crypto'

const SIGNATURE_PATTERN = /^sha256=([0-9a-f]{64})$/i

/** Printable ASCII without spaces: what Meta sends, and nothing a reflection could abuse. */
const CHALLENGE_PATTERN = /^[\x21-\x7e]{1,512}$/

/**
 * `X-Hub-Signature-256: sha256=<hex>` — the HMAC-SHA256 of the raw request
 * bytes, keyed by the app secret. Computed over the bytes exactly as they
 * arrived, never a re-serialized body, and compared in constant time. A
 * missing or malformed header is simply not a valid signature.
 */
export const verifyMetaSignature = (input: {
  appSecret: string
  signatureHeader: string | undefined
  rawBody: Buffer
}): boolean => {
  if (!input.appSecret || !input.signatureHeader) return false
  const match = SIGNATURE_PATTERN.exec(input.signatureHeader.trim())
  if (!match?.[1]) return false
  const provided = Buffer.from(match[1], 'hex')
  const expected = createHmac('sha256', input.appSecret).update(input.rawBody).digest()
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

/**
 * The subscription handshake: `hub.mode=subscribe` with the deployment's verify
 * token is answered with `hub.challenge`, as plain text. Anything else is
 * `null`, which the route answers `403`.
 */
export const answerMetaWebhookChallenge = (input: {
  verifyToken: string
  mode?: string
  token?: string
  challenge?: string
}): string | null => {
  if (!input.verifyToken || input.mode !== 'subscribe' || input.token === undefined) return null
  if (!input.challenge || !CHALLENGE_PATTERN.test(input.challenge)) return null
  const expected = Buffer.from(input.verifyToken, 'utf8')
  const provided = Buffer.from(input.token, 'utf8')
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null
  return input.challenge
}
