import { randomUUID } from 'node:crypto'
import { AT_REST_SECRET_PURPOSE, openSecret, sealSecret, toEncryptionKeyRing } from '@nessie/runtime'
import type { CommsWhatsAppBusiness } from '@prisma/client'
import type { WhatsAppRuntime } from './whatsapp-runtime.js'
import { TwilioProviderError } from './twilio-provider-request.js'
import type { WhatsAppProviderAccount } from './whatsapp-provider.js'

/** One creation attempt per durable business. A lost response is discovered, never re-created. */
export const ensureWhatsAppAccount = async (runtime: WhatsAppRuntime, business: CommsWhatsAppBusiness):
  Promise<WhatsAppProviderAccount | null> => {
  if (business.parentAccountSid !== runtime.provider.parentAccountSid) {
    throw new TwilioProviderError('ACCOUNT_BINDING_MISMATCH')
  }
  if (business.accountSid) {
    const account = await runtime.provider.readAccount(business.accountSid)
    // An operator may rotate Twilio's subaccount credential. Adopt only this exact parent's authenticated receipt.
    const purpose = AT_REST_SECRET_PURPOSE.commsWhatsAppCredential
    const prior = business.authTokenCiphertext
      ? openSecret(runtime.encryption, business.authTokenCiphertext, purpose) : null
    if (prior !== account.auth_token) {
      await runtime.prisma.commsWhatsAppBusiness.updateMany({ where: { id: business.id,
        accountSid: account.sid, authTokenCiphertext: business.authTokenCiphertext }, data: {
        authTokenCiphertext: sealSecret(runtime.encryption, account.auth_token, purpose),
        keyVersion: toEncryptionKeyRing(runtime.encryption).activeVersion,
      } })
    }
    return account
  }
  if (!runtime.admitNew) return null
  const leaseId = randomUUID()
  const now = new Date()
  const claimed = await runtime.prisma.commsWhatsAppBusiness.updateMany({ where: { id: business.id,
    state: { in: ['new', 'creating', 'uncertain'] }, accountSid: null,
    OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
  }, data: { leaseId, leaseUntil: new Date(now.getTime() + 120_000), checkedAt: now } })
  if (!claimed.count) return null
  let creating = false
  const current = await runtime.prisma.commsWhatsAppBusiness.findFirstOrThrow({ where: { id: business.id, leaseId } })
  try {
    let account = await runtime.provider.findAccount(business.id)
    if (!account && !current.createAttemptedAt) {
      const admitted = await runtime.prisma.commsWhatsAppBusiness.updateMany({
        where: { id: business.id, leaseId, createAttemptedAt: null },
        data: { createAttemptedAt: now, state: 'creating' } })
      if (!admitted.count) return null
      creating = true
      account = await runtime.provider.createAccount(business.id)
    }
    if (!account) {
      await runtime.prisma.commsWhatsAppBusiness.updateMany({ where: { id: business.id, leaseId },
        data: { state: 'uncertain', failureCode: 'ACCOUNT_CREATE_UNCONFIRMED' } })
      return null
    }
    const ciphertext = sealSecret(runtime.encryption, account.auth_token,
      AT_REST_SECRET_PURPOSE.commsWhatsAppCredential)
    const stored = await runtime.prisma.commsWhatsAppBusiness.updateMany({ where: { id: business.id, leaseId },
      data: { state: 'ready', accountSid: account.sid, authTokenCiphertext: ciphertext,
        keyVersion: toEncryptionKeyRing(runtime.encryption).activeVersion, failureCode: null } })
    return stored.count === 1 ? account : null
  } catch (error) {
    if (error instanceof TwilioProviderError) {
      await runtime.prisma.commsWhatsAppBusiness.updateMany({ where: { id: business.id, leaseId },
        data: { ...(creating && !error.uncertain ? { state: 'failed' }
          : error.uncertain || current.createAttemptedAt ? { state: 'uncertain' } : {}), failureCode: error.code } })
    }
    throw error
  } finally {
    await runtime.prisma.commsWhatsAppBusiness.updateMany({ where: { id: business.id, leaseId },
      data: { leaseId: null, leaseUntil: null } })
  }
}
