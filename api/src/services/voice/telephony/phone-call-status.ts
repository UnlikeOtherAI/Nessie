import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { TwilioCallStatusCallback, nextPhoneCallStatus, terminalPhoneCallStatus,
  type PhoneCallProgress } from './twilio-call-status.js'

type StoredPhoneCallEvent = {
  id: string
  sequenceNumber: number
  status: string
  errorCode: string | null
  durationSeconds: number | null
  receivedAt: string
}

const readCallEvents = (value: unknown): StoredPhoneCallEvent[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is StoredPhoneCallEvent =>
      Boolean(entry) && typeof entry === 'object'
      && typeof (entry as Record<string, unknown>).sequenceNumber === 'number'
      && typeof (entry as Record<string, unknown>).status === 'string')
    : []

/** Serialize callbacks on the durable call row; Twilio fires in order but delivery is unordered. */
export const recordPhoneCallStatus = async (prisma: PrismaClient, input: {
  callId: string; accountSid: string; fields: Record<string, string>
}): Promise<'recorded' | 'unavailable'> => {
  const callback = TwilioCallStatusCallback.parse(input.fields)
  if (callback.AccountSid !== input.accountSid) return 'unavailable'
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM phone_calls WHERE id = ${input.callId}::uuid FOR UPDATE`
    if (locked.length !== 1) return 'unavailable'
    const call = await tx.phoneCall.findUnique({ where: { id: input.callId } })
    if (!call || call.accountSid !== input.accountSid
      || call.fromNumber !== callback.From || call.toNumber !== callback.To
      || (call.providerCallSid && call.providerCallSid !== callback.CallSid)) return 'unavailable'
    const duration = terminalPhoneCallStatus(callback.CallStatus) ? callback.CallDuration : undefined
    if (duration !== undefined && call.durationSeconds !== null && call.durationSeconds !== duration) {
      throw new Error('Telephone duration receipt changed')
    }
    const events = readCallEvents(call.events)
    const existingIndex = events.findIndex((entry) => entry.sequenceNumber === callback.SequenceNumber)
    if (existingIndex >= 0) {
      if (duration !== undefined) {
        const event = events[existingIndex]!
        if (event.status !== callback.CallStatus
          || (event.durationSeconds !== null && event.durationSeconds !== duration)) {
          throw new Error('Telephone duration event changed')
        }
        const nextEvents = event.durationSeconds === null
          ? events.map((entry, idx) => idx === existingIndex ? { ...entry, durationSeconds: duration } : entry)
          : events
        if (event.durationSeconds === null || call.durationSeconds === null) {
          await tx.phoneCall.update({
            where: { id: call.id },
            data: {
              ...(event.durationSeconds === null ? { events: nextEvents as unknown as Prisma.InputJsonValue } : {}),
              ...(call.durationSeconds === null ? { durationSeconds: duration } : {}),
            },
          })
        }
      }
      return 'recorded'
    }
    const newEvent: StoredPhoneCallEvent = {
      id: randomUUID(),
      sequenceNumber: callback.SequenceNumber,
      status: callback.CallStatus,
      errorCode: callback.ErrorCode ?? null,
      durationSeconds: duration ?? null,
      receivedAt: new Date().toISOString(),
    }
    const next = nextPhoneCallStatus({ status: call.status as PhoneCallProgress,
      sequence: call.lastProviderSequence },
    { status: callback.CallStatus, sequence: callback.SequenceNumber })
    await tx.phoneCall.update({ where: { id: call.id }, data: {
      events: [...events, newEvent] as unknown as Prisma.InputJsonValue,
      providerCallSid: call.providerCallSid ?? callback.CallSid,
      status: next.status, lastProviderSequence: next.sequence,
      ...(call.direction === 'outbound' ? { dispatchState: 'accepted' } : {}),
      ...(callback.CallStatus === 'in-progress' && !call.answeredAt ? { answeredAt: new Date() } : {}),
      ...(callback.CallStatus === 'completed' || callback.CallStatus === 'busy'
        || callback.CallStatus === 'failed' || callback.CallStatus === 'no-answer'
        || callback.CallStatus === 'canceled' ? { endedAt: call.endedAt ?? new Date() } : {}),
      ...(duration !== undefined && call.durationSeconds === null ? { durationSeconds: duration } : {}),
    } })
    return 'recorded'
  })
}

/** Inbound number callbacks have a fixed URL; their CallSid locates the already admitted call. */
export const recordIncomingPhoneCallStatus = async (prisma: PrismaClient, input: {
  accountSid: string; fields: Record<string, string>
}): Promise<'recorded' | 'unavailable'> => {
  const callback = TwilioCallStatusCallback.parse(input.fields)
  if (callback.AccountSid !== input.accountSid) return 'unavailable'
  const call = await prisma.phoneCall.findUnique({ where: { providerCallSid: callback.CallSid },
    select: { id: true, direction: true } })
  if (!call || call.direction !== 'inbound') return 'unavailable'
  return recordPhoneCallStatus(prisma, { ...input, callId: call.id })
}
