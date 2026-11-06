import { AT_REST_SECRET_PURPOSE, openSecret } from '@nessie/runtime'
import { CommsMediaError, twilioDownloadMedia, twilioInboundMedia } from '@nessie/team-admin'
import type { CommsSourceDeps, CommsSourceMessage, CommsFileSource } from './sources.js'

/** The receipt pins files to this endpoint's subaccount, independently of current customer/team navigation. */
export const whatsappFileSource = (deps: CommsSourceDeps, message: CommsSourceMessage): CommsFileSource => {
  const read = async () => {
    if (!message.stream || !message.providerMessageId) throw new CommsMediaError('gone')
    const receipt = await deps.prisma.commsWhatsAppReceipt.findFirst({ where: {
      messageSid: message.providerMessageId, kind: 'inbound', processedAt: { not: null },
      sender: { endpointId: message.stream.endpoint.id },
    }, include: { sender: { include: { business: true } } } })
    const business = receipt?.sender.business
    if (!receipt || !business?.accountSid || !business.authTokenCiphertext
      || receipt.accountSid !== business.accountSid) throw new CommsMediaError('gone')
    return { receipt, accountSid: business.accountSid, authToken: openSecret(deps.encryptionKeyRing,
      business.authTokenCiphertext, AT_REST_SECRET_PURPOSE.commsWhatsAppCredential) }
  }
  let source: ReturnType<typeof read> | undefined
  return async index => {
    source ??= read()
    const { receipt, accountSid, authToken } = await source
    const media = twilioInboundMedia(receipt.fields as Record<string, unknown>, {
      accountSid, messageSid: receipt.messageSid,
    })[index]
    if (!media) throw new CommsMediaError('gone')
    const file = await twilioDownloadMedia({ accountSid, username: accountSid, password: authToken,
      messageSid: receipt.messageSid, mediaSid: media.mediaSid, maxBytes: deps.maxBytes, fetchImpl: deps.fetchImpl })
    return { bytes: file.bytes, contentType: media.contentType, filename: null }
  }
}
