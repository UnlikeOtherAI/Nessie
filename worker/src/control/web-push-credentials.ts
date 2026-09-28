import { assertValidVapidSubject, loadVapidPrivateKey, type WebPushCredentials } from '@nessie/push'

/** The deployment's browser Web Push keys, as `config.webPush` carries them. */
export type WebPushConfig = {
  publicKey?: string | undefined
  privateKey?: string | undefined
  subject?: string | undefined
}

export type WebPushCredentialsResolution =
  | { status: 'configured'; credentials: WebPushCredentials }
  | { status: 'not_configured' }
  | { status: 'invalid'; reason: string }

/**
 * Validate the VAPID subject and key material once, at startup, rather than
 * per notification: a malformed configuration turns browser push off with one
 * warning instead of an error on every subscription for ever. Every
 * subscription file that delivers push resolves its credentials here.
 */
export const resolveWebPushCredentials = (webPush: WebPushConfig): WebPushCredentialsResolution => {
  if (!webPush.publicKey || !webPush.privateKey || !webPush.subject) {
    return { status: 'not_configured' }
  }
  const credentials: WebPushCredentials = {
    publicKey: webPush.publicKey,
    privateKey: webPush.privateKey,
    subject: webPush.subject,
  }
  try {
    assertValidVapidSubject(credentials.subject)
    loadVapidPrivateKey(credentials)
  } catch (error) {
    return { status: 'invalid', reason: error instanceof Error ? error.message : String(error) }
  }
  return { status: 'configured', credentials }
}
