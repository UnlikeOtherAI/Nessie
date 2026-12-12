import { createHmac, timingSafeEqual } from 'node:crypto'
import { UoaRevocationDeliverySchema, type UoaRevocationEvent } from '@nessie/schemas'

export type UoaRevocationVerification =
  | { ok: true; event: UoaRevocationEvent }
  | { ok: false }

/** The overlap keyring is dedicated to this consumer, independent of OAuth credentials. */
export const parseUoaRevocationKeys = (value: string | undefined): ReadonlyMap<string, string> => {
  if (!value) return new Map()
  let raw: unknown
  try { raw = JSON.parse(value) } catch { throw new Error('UOA_REVOCATION_KEYS_INVALID') }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('UOA_REVOCATION_KEYS_INVALID')
  const entries = Object.entries(raw)
  if (!entries.length || entries.length > 3 || entries.some(([id, secret]) =>
    !/^[A-Za-z0-9_-]{1,64}$/.test(id) || typeof secret !== 'string' || secret.length < 43 || secret.length > 1024)) {
    throw new Error('UOA_REVOCATION_KEYS_INVALID')
  }
  return new Map(entries.map(([id, secret]) => [id, String(secret)]))
}

/** Verify original bytes before decoding. Delivery time, rather than event age, bounds replay. */
export const verifyUoaRevocationDelivery = (input: {
  rawBody: Buffer; keyId: unknown; timestamp: unknown; signature: unknown;
  keys: ReadonlyMap<string, string>; audience: string; now?: number
}): UoaRevocationVerification => {
  const { rawBody, keyId, timestamp, signature, keys, audience } = input
  if (!rawBody.length || rawBody.length > 65_536 || typeof keyId !== 'string'
    || typeof timestamp !== 'string' || !/^\d{10}$/.test(timestamp)
    || typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return { ok: false }
  const secret = keys.get(keyId)
  if (!secret || Math.abs((input.now ?? Date.now()) - Number(timestamp) * 1000) > 300_000) return { ok: false }
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest()
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return { ok: false }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(rawBody)
    const parsed = UoaRevocationDeliverySchema.safeParse(JSON.parse(text))
    if (!parsed.success || parsed.data.audience !== audience || parsed.data.event.client_domain !== audience) {
      return { ok: false }
    }
    return { ok: true, event: parsed.data.event }
  } catch { return { ok: false } }
}
