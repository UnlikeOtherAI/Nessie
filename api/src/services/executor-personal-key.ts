import { createHash, createPublicKey } from 'node:crypto'

/** Canonical Ed25519 companion key; the fingerprint is shared by challenge, host and original receipt. */
export const personalCompanionKeyFingerprint = (publicKey: string): string => {
  try {
    const bytes = Buffer.from(publicKey, 'base64url')
    const key = createPublicKey({ key: bytes, format: 'der', type: 'spki' })
    if (key.asymmetricKeyType !== 'ed25519'
      || key.export({ type: 'spki', format: 'der' }).toString('base64url') !== publicKey) throw new Error('invalid')
    return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  } catch { throw new Error('CHATGPT_KEY_INVALID') }
}
