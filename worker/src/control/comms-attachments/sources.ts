import type { PrismaClient } from '@prisma/client'
import { parseWhatsAppConnection } from '@nessie/db'
import { parseMailboxThreadToken, readMailboxMessageParts, type MailboxMessagePart } from '@nessie/agent-mail'
import { MetaGraphError, type MetaGraphClient, type MetaMessageFile } from '@nessie/comms-meta'
import { AT_REST_SECRET_PURPOSE, openSecret, safeFetch, type EncryptionKeyRingInput } from '@nessie/runtime'
import {
  isPrivateOutboxBinding,
  privateOutboxSource,
  readConnectedMailAttachment, prepareCommsEndpointMonitor, prepareCommsSourceAuthority, CommsSourceAuthorityError,
  readCommsMediaBody, commsMediaStatusFailure, claimCommsEndpointHealth,
  CommsMediaError,
  downloadCommsMedia,
  mailboxDialOptions,
  mailboxEndpointsFor,
  openCommsMetaPageToken,
  smsDownloadMedia,
  smsInboundMedia,
  type CommsMediaFetch,
  type SmsProviderContext,
} from '@nessie/team-admin'

/*
 * Where a stored Clients message's files are read from, per provider
 * (docs/standards/clients-meta-channels.md → "Receiving"): Meta's CDN by the
 * webhook's URL or by reading the message again, Twilio's media by the MMS
 * receipt, and a connected mailbox's MIME parts by the message's UID. Each
 * answers one entry at a time, and says why it cannot.
 */

export type FetchedCommsFile = { bytes: Buffer; contentType: string | null; filename: string | null }

/** Reads the file at one position of the message's attachment list. */
export type CommsFileSource = (index: number) => Promise<FetchedCommsFile>

export type CommsSourceDeps = {
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission
  uoaAssuranceResolver?: import('@nessie/runtime').UoaAssuranceResolver
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  metaClient: MetaGraphClient | null
  sms: SmsProviderContext | null
  threadTokenSecret: string | undefined
  maxBytes: number
  fetchImpl?: CommsMediaFetch
}

export type CommsSourceMessage = {
  whatsAppMediaId?: string | null
  providerMessageId: string | null
  stream: {
    externalStreamId: string
    endpoint: {
      id: string; provider: string; organizationId: string; monitorUserId: string | null
      externalAccountId?: string; personalOwnerUserId?: string | null; audience?: string | null
      address?: string; status?: string
      metaPageConnectionId: string | null; mailboxConnectionId: string | null; gmailConnectionId?: string | null;
        teamId?: string
    }
  } | null
}

const gone = () => new CommsMediaError('gone')
const unavailable = () => new CommsMediaError('unavailable')

const whatsAppSource = (deps: CommsSourceDeps, endpointId: string, mediaId: string | null): CommsFileSource =>
  async index => {
    if (index !== 0 || !mediaId || !deps.metaClient?.whatsAppMediaUrl) throw gone()
    const endpoint = await deps.prisma.commsEndpoint.findFirst({ where: { id: endpointId, status: 'active',
      provider: 'whatsapp' }, select: { organizationId: true, teamId: true, audience: true, personalOwnerUserId: true,
      monitorUserId: true, monitorAuthorizationOrigin: true, monitorAuthorityRevision: true } })
    if (!endpoint?.monitorUserId || !endpoint.audience ||
      (endpoint.audience === 'personal' && endpoint.personalOwnerUserId !== endpoint.monitorUserId)) throw gone()
    const scope = { organizationId: endpoint.organizationId, teamId: endpoint.teamId, userId: endpoint.monitorUserId }
    const credentials = async () => {
      try {
        const consume = await prepareCommsSourceAuthority(deps.prisma, scope, endpoint.monitorAuthorizationOrigin,
          { humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver })
        return await deps.prisma.$transaction(async tx => {
          const ep = await tx.commsEndpoint.findFirst({
            where: {
              id: endpointId,
              status: 'active',
              audience: endpoint.audience,
              personalOwnerUserId: endpoint.personalOwnerUserId,
              monitorUserId: scope.userId,
              monitorAuthorityRevision: endpoint.monitorAuthorityRevision,
            },
            select: { whatsappConnection: true, monitorAuthorizationOrigin: true },
          })
          const binding = parseWhatsAppConnection(ep?.whatsappConnection)
          if (!ep || !binding?.subscribedAt || !binding.tokenCiphertext) throw gone()
          await consume(tx, ep.monitorAuthorizationOrigin)
          return { phoneId: binding.phoneId,
            token: openSecret(deps.encryptionKeyRing, binding.tokenCiphertext,
              AT_REST_SECRET_PURPOSE.whatsAppCredential) }
        })
      } catch (error) {
        if (error instanceof CommsSourceAuthorityError) throw error.status === 'denied' ? gone() : unavailable()
        throw error
      }
    }
    const located = await deps.metaClient.whatsAppMediaUrl({ ...await credentials(), mediaId }).catch(async (error) => {
      // Meta refused the number's token: the channel needs reconnecting, and its owner hears it once.
      if (!(error instanceof MetaGraphError) || error.code !== 'NEEDS_REAUTHORIZATION') throw error
      await claimCommsEndpointHealth(deps.prisma, { endpointId, next: 'provider_needs_reauthorization' })
      throw gone()
    })
    const { url, contentType } = located
    const { token } = await credentials()
    const response = await (deps.fetchImpl ?? safeFetch)(url, { headers: { authorization: 'Bearer ' + token,
      'accept-encoding': 'identity' }, signal: AbortSignal.timeout(60_000) }, { credentialsPresent: true, maxRedirects: 0 })
    if (!response.ok) { await response.body?.cancel(); throw commsMediaStatusFailure(response.status) }
    const bytes = await readCommsMediaBody(response, deps.maxBytes)
    if (!bytes.length) throw gone()
    await credentials()
    return { bytes, contentType: contentType ?? response.headers.get('content-type'), filename: null }
  }

const metaSource = (
  deps: CommsSourceDeps,
  message: CommsSourceMessage & { stream: NonNullable<CommsSourceMessage['stream']> },
  sources: ReadonlyArray<string | null> | undefined,
): CommsFileSource => {
  let listed: Promise<MetaMessageFile[]> | null = null
  // Meta is asked where the files are now once per job, and only when needed.
  const relisted = (): Promise<MetaMessageFile[]> => {
    listed ??= (async () => {
      const connectionId = message.stream.endpoint.metaPageConnectionId
      if (!deps.metaClient || !connectionId || !message.providerMessageId) throw gone()
      const pageToken = await openCommsMetaPageToken(deps.prisma, { connectionId }, {
        encryptionSecret: deps.encryptionKeyRing,
      })
      if (!pageToken) throw gone()
      try {
        return await deps.metaClient.messageAttachments({ messageId: message.providerMessageId, pageToken })
      } catch {
        throw unavailable()
      }
    })()
    return listed
  }
  return async (index) => {
    const delivered = sources?.[index] ?? null
    if (delivered) {
      try {
        const file = await downloadCommsMedia(delivered, { maxBytes: deps.maxBytes, fetchImpl: deps.fetchImpl })
        return { ...file, filename: null }
      } catch (error) {
        if (error instanceof CommsMediaError && error.reason === 'too_large') throw error
        // A webhook's link may have expired: Meta is asked for a fresh one.
      }
    }
    const file = (await relisted())[index]
    if (!file?.url) throw gone()
    const downloaded = await downloadCommsMedia(file.url, { maxBytes: deps.maxBytes, fetchImpl: deps.fetchImpl })
    return { bytes: downloaded.bytes, contentType: file.mimeType ?? downloaded.contentType, filename: file.name }
  }
}

const smsSource = (
  deps: CommsSourceDeps,
  message: CommsSourceMessage,
): CommsFileSource => {
  let media: Promise<ReturnType<typeof smsInboundMedia>> | null = null
  const listed = (): Promise<ReturnType<typeof smsInboundMedia>> => {
    media ??= (async () => {
      if (!deps.sms || !message.providerMessageId) throw gone()
      const receipt = await deps.prisma.smsReceipt.findFirst({
        where: { messageSid: message.providerMessageId, kind: 'inbound', accountSid: deps.sms.config.accountSid },
        select: { accountSid: true, fields: true },
      })
      if (!receipt || typeof receipt.fields !== 'object' || receipt.fields === null) throw gone()
      return smsInboundMedia(receipt.fields as Record<string, unknown>, {
        accountSid: receipt.accountSid, messageSid: message.providerMessageId,
      })
    })()
    return media
  }
  return async (index) => {
    const item = (await listed())[index]
    if (!item || !deps.sms || !message.providerMessageId) throw gone()
    const file = await smsDownloadMedia(deps.sms, {
      messageSid: message.providerMessageId, mediaSid: item.mediaSid, maxBytes: deps.maxBytes,
    })
    return { bytes: file.bytes, contentType: item.contentType, filename: null }
  }
}

const emailSource = (
  deps: CommsSourceDeps,
  message: CommsSourceMessage & { stream: NonNullable<CommsSourceMessage['stream']> },
  indexes: readonly number[],
): CommsFileSource => {
  let parts: Promise<Map<number, MailboxMessagePart>> | null = null
  // One mailbox session reads every pending part of the message.
  const read = (): Promise<Map<number, MailboxMessagePart>> => {
    parts ??= (async () => {
      const { endpoint } = message.stream
      const uid = Number(message.providerMessageId)
      if (!endpoint.mailboxConnectionId || !endpoint.monitorUserId || !Number.isSafeInteger(uid) || uid < 1) {
        throw gone()
      }
      // The same authority the intake that imported the message held.
      const decision = await (await prepareCommsEndpointMonitor(deps.prisma, endpoint.id, {
        humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver,
      }))(deps.prisma)
      if (decision === 'denied') throw gone()
      if (decision === 'unavailable') throw unavailable()
      const connection = await deps.prisma.mailboxConnection.findUnique({ where: { id: endpoint.mailboxConnectionId } })
      if (!connection || connection.status !== 'active') throw gone()
      const token = parseMailboxThreadToken(message.stream.externalStreamId, {
        accountId: connection.id, folder: 'INBOX', secret: deps.threadTokenSecret ?? '',
      })
      if (!token) throw gone()
      let answer: MailboxMessagePart[] | null
      try {
        answer = await readMailboxMessageParts(
          await mailboxEndpointsFor(deps.prisma, connection, deps.encryptionKeyRing),
          { uid, uidValidity: token.uidValidity, indexes, maxBytes: deps.maxBytes },
          mailboxDialOptions(deps.threadTokenSecret),
        )
      } catch {
        throw unavailable()
      }
      if (!answer) throw gone()
      return new Map(answer.map((part) => [part.index, part]))
    })()
    return parts
  }
  return async (index) => {
    const part = (await read()).get(index)
    if (!part) throw gone()
    if (part.status !== 'read') throw new CommsMediaError(part.status === 'too_large' ? 'too_large' : 'gone')
    return { bytes: part.content, contentType: part.contentType, filename: part.filename }
  }
}

/** The reader for this message's provider; every entry of a provider Nessie cannot read is gone. */
export const commsFileSource = (
  deps: CommsSourceDeps,
  message: CommsSourceMessage,
  input: { sources: ReadonlyArray<string | null> | undefined; indexes: readonly number[] },
): CommsFileSource => {
  const stream = message.stream
  if (!stream) return async () => { throw gone() }
  const provider = stream.endpoint.provider
  if (provider === 'facebook' || provider === 'instagram') return metaSource(deps, { ...message, stream }, input.sources)
  if (provider === 'whatsapp') return whatsAppSource(deps, stream.endpoint.id, message.whatsAppMediaId ?? null)
  if (provider === 'sms') return smsSource(deps, message)
  if (provider === 'email' && stream.endpoint.externalAccountId
    && isPrivateOutboxBinding(stream.endpoint.externalAccountId)) return async index => {
    const { endpoint } = stream
    if (!endpoint.personalOwnerUserId || !endpoint.teamId || !message.providerMessageId
      || !endpoint.externalAccountId) throw gone()
    const source = await privateOutboxSource(deps.prisma, {
      id: endpoint.id,
      organizationId: endpoint.organizationId,
      teamId: endpoint.teamId,
      address: endpoint.address ?? '',
      status: endpoint.status ?? 'active',
      audience: endpoint.audience ?? null,
      personalOwnerUserId: endpoint.personalOwnerUserId,
      externalAccountId: endpoint.externalAccountId,
    }, endpoint.personalOwnerUserId).catch(() => null)
    if (!source) throw gone()
    const file = await readConnectedMailAttachment(deps.prisma,
      { userId: endpoint.personalOwnerUserId, teamId: endpoint.teamId, organizationId: endpoint.organizationId }, {
        source: source.source, accountId: source.accountId, threadId: stream.externalStreamId,
        messageId: message.providerMessageId, attachmentIndex: index,
        ...(source.source === 'mailbox' ? { folder: 'INBOX' } : {}),
      }, {
        encryptionSecret: deps.encryptionKeyRing,
        threadTokenSecret: deps.threadTokenSecret,
        fetchImpl: deps.fetchImpl,
        sharedGmailHistory: true,
      })
    return { bytes: file.content, contentType: file.contentType, filename: file.filename }
  }
  if (provider === 'email' && stream.endpoint.gmailConnectionId) return async index => {
    const { endpoint } = stream
    if (!endpoint.monitorUserId || !endpoint.teamId || !endpoint.gmailConnectionId
      || !message.providerMessageId) throw gone()
    const authority = await prepareCommsEndpointMonitor(deps.prisma, endpoint.id,
      { humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver })
    if (await authority(deps.prisma) !== 'allowed') throw unavailable()
    const file = await readConnectedMailAttachment(deps.prisma,
      { userId: endpoint.monitorUserId, teamId: endpoint.teamId, organizationId: endpoint.organizationId }, {
        source: 'gmail', accountId: endpoint.gmailConnectionId, threadId: stream.externalStreamId,
        messageId: message.providerMessageId, attachmentIndex: index,
      }, { encryptionSecret: deps.encryptionKeyRing, fetchImpl: deps.fetchImpl, sharedGmailHistory: true })
    if (await authority(deps.prisma) !== 'allowed') throw gone()
    return { bytes: file.content, contentType: file.contentType, filename: file.filename }
  }
  if (provider === 'email') return emailSource(deps, { ...message, stream }, input.indexes)
  return async () => { throw gone() }
}
