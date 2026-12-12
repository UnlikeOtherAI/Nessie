import { signaturePublicApiOrigin } from '../email-signature.js'

export const outboxPixelOrigin = (): string | null => {
  try {
    const url = new URL(signaturePublicApiOrigin())
    return url.protocol === 'https:' ? url.origin : null
  } catch { return null }
}

export const outboxTrackingDisabledBy = (teamEnabled: boolean): 'team' | 'server' | undefined =>
  !teamEnabled ? 'team' : !outboxPixelOrigin() ? 'server' : undefined
