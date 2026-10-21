import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { PhoneCall, PrismaClient } from '@prisma/client'
import { z } from 'zod'

const Id = z.string().uuid()
const Sid = (prefix: string) => z.string().regex(new RegExp(`^${prefix}[a-fA-F0-9]{32}$`))
const AccountSid = Sid('AC')
const CallSid = Sid('CA')
const StreamSid = Sid('MZ')
const STREAM_LEASE_MS = 90_000

const digest = (value: string): string => createHash('sha256').update(value).digest('hex')

/** A retry of one signed TwiML answer receives the same short-lived nonce. */
const nonceFor = (call: PhoneCall, authToken: string): string => createHmac('sha256', authToken)
  .update(`twilio-media-v1:${call.id}:${call.providerCallSid}:${call.createdAt.toISOString()}`)
  .digest('base64url')

const matches = (left: string, right: string): boolean => {
  const a = Buffer.from(left, 'hex'), b = Buffer.from(right, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Only a paid, selected agent call can receive a media connection credential. */
const ready = (call: PhoneCall, accountSid: string, callSid: string, now: Date): boolean =>
  call.accountSid === accountSid && call.providerCallSid === callSid
  && (call.direction === 'inbound' || call.direction === 'outbound')
  && call.agentId !== null && call.modelProvider !== null && call.modelId !== null
  && call.billingState === 'reserved' && call.endedAt === null
  && (call.direction !== 'inbound'
    || (call.callerSubject !== null
      && ['team_member', 'personal_owner', 'personal_guest'].includes(call.callerAccessScope ?? '')
      && ['verified', 'registered_caller_id'].includes(call.proofState)
      && call.callerProofExpiresAt !== null
      && call.callerProofExpiresAt > now))

export const preparePhoneMediaLease = async (prisma: PrismaClient, input: {
  callId: string; accountSid: string; callSid: string; authToken: string; now?: Date
}): Promise<string | null> => {
  const callId = Id.parse(input.callId), accountSid = AccountSid.parse(input.accountSid)
  const callSid = CallSid.parse(input.callSid), now = input.now ?? new Date()
  if (!input.authToken) return null
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM phone_calls WHERE id = ${callId}::uuid FOR UPDATE`
    if (locked.length !== 1) return null
    const call = await tx.phoneCall.findUnique({ where: { id: callId } })
    if (!call || !ready(call, accountSid, callSid, now) || call.streamClaimedAt) return null
    const nonce = nonceFor(call, input.authToken)
    const hash = digest(nonce)
    if (call.streamNonceHash) {
      return call.streamExpiresAt && call.streamExpiresAt > now
        && matches(call.streamNonceHash, hash) ? nonce : null
    }
    await tx.phoneCall.update({ where: { id: callId }, data: {
      streamNonceHash: hash, streamExpiresAt: new Date(now.getTime() + STREAM_LEASE_MS),
    } })
    return nonce
  })
}

/** The first valid start frame wins across API instances; a replay never opens another model. */
export const claimPhoneMediaLease = async (prisma: PrismaClient, input: {
  callId: string; accountSid: string; callSid: string; streamSid: string; nonce: string; now?: Date
}): Promise<PhoneCall | null> => {
  const callId = Id.parse(input.callId), accountSid = AccountSid.parse(input.accountSid)
  const callSid = CallSid.parse(input.callSid), streamSid = StreamSid.parse(input.streamSid)
  const now = input.now ?? new Date()
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(input.nonce)) return null
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM phone_calls WHERE id = ${callId}::uuid FOR UPDATE`
    if (locked.length !== 1) return null
    const call = await tx.phoneCall.findUnique({ where: { id: callId } })
    if (!call || !ready(call, accountSid, callSid, now) || !call.streamNonceHash
      || !call.streamExpiresAt || call.streamExpiresAt <= now || call.streamClaimedAt
      || call.streamSid || !matches(call.streamNonceHash, digest(input.nonce))) return null
    return tx.phoneCall.update({ where: { id: callId }, data: {
      streamClaimedAt: now, streamSid,
    } })
  })
}
