import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { resolveSelectedTeamManagement, SmsDomainError } from '@nessie/team-admin'
import { z } from 'zod'
import type { RouteDeps } from '../../../routes/types.js'
import { mayReadPhoneTranscript, phoneCallListWhere } from './phone-call-transcript.js'
import { publicPhoneTransfer } from './phone-transfer.js'
import { readPhoneCallUsage } from './phone-call-usage.js'
import { PhoneBillingOperation } from './phone-call-funding.js'

/** Why Nessie ended each call, when it did: credits ran out or the call reached its longest length. */
const phoneCallEndings = async (prisma: PrismaClient, organizationId: string, callIds: string[]) => {
  const operations = callIds.length ? await prisma.smsOperation.findMany({ where: { organizationId,
    kind: 'voice_call', key: { in: callIds } }, select: { key: true, input: true } }) : []
  return new Map(operations.map(operation => [operation.key,
    PhoneBillingOperation.safeParse(operation.input).data?.endedFor ?? null]))
}

export const resolvePhoneActorAccess = async (deps: RouteDeps, actor: AuthorizedActionContext, manage = true) => {
  if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) return null
  const access = await resolveSelectedTeamManagement(deps.prisma, actor,
    { assuranceResolver: deps.uoaAssuranceResolver })
  return access.isTeamMember && (!manage || access.canManageTeam) && access.teamId === actor.tenant.teamId
    ? { actor, canManageTeam: access.canManageTeam } : null
}

export const PhoneCallListInput = z.object({ numberId: z.string().uuid().optional()
  .describe('Only the calls made or received on this number (a number ID from nessie_clients_sms_team_numbers).') }).strict()

export const PhoneCallUsageInput = z.object({
  month: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/).optional(),
}).strict()
export const listPhoneCalls = async (prisma: PrismaClient, actor: AuthorizedActionContext, canManageTeam: boolean,
  numberId?: string) => {
  const visible = phoneCallListWhere({
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
    subject: actor.actionContext.uoaIdentity?.subject ?? null, canManageTeam,
  })
  // A number's calls are chosen before the newest 50 are, so a busy number cannot push another's out.
  const calls = await prisma.phoneCall.findMany({
    where: numberId ? { AND: [visible, { allocation: { numberId } }] } : visible, orderBy: { createdAt: 'desc' }, take: 50,
  select: { id: true, direction: true, fromNumber: true, toNumber: true, status: true,
    billingState: true, dispatchState: true, createdAt: true, answeredAt: true, endedAt: true, agentId: true,
    callerSubject: true, initiatedBySubject: true, durationSeconds: true, consumedCredits: true,
    transfer: { select: { id: true, toNumber: true, state: true, providerStatus: true,
      billingState: true, deadline: true, createdAt: true, durationSeconds: true,
      consumedCredits: true } } } })
  const endings = await phoneCallEndings(prisma, actor.tenant.organizationId, calls.map(call => call.id))
  return { calls: calls.map(({ callerSubject, initiatedBySubject, transfer, consumedCredits, ...call }) => ({ ...call,
    endedFor: endings.get(call.id) ?? null,
    participantSubject: call.direction === 'inbound' ? callerSubject : initiatedBySubject,
    consumedCredits: consumedCredits?.toString() ?? null,
    historyAvailable: mayReadPhoneTranscript({ ...call, callerSubject, initiatedBySubject },
      actor.actionContext.uoaIdentity?.subject ?? null),
    transfer: transfer ? { id: transfer.id, to: transfer.toNumber, state: transfer.state,
      status: transfer.providerStatus, billingState: transfer.billingState,
      deadline: transfer.deadline, createdAt: transfer.createdAt,
      durationSeconds: transfer.durationSeconds,
      consumedCredits: transfer.consumedCredits?.toString() ?? null } : null,
  })) }
}

export const readPhoneHistory = async (prisma: PrismaClient, actor: AuthorizedActionContext, callId: string) => {
  const call = await prisma.phoneCall.findFirst({ where: { id: callId,
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId } })
  if (!call || !mayReadPhoneTranscript(call, actor.actionContext.uoaIdentity?.subject ?? null)) {
    throw new SmsDomainError('VOICE_CALL_NOT_FOUND', 404)
  }
  const [entries, transfer] = await Promise.all([
    prisma.phoneCallTranscript.findMany({ where: { callId: call.id },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }], take: 257,
      select: { id: true, text: true, receivedAt: true } }),
    prisma.phoneCallTransfer.findUnique({ where: { callId: call.id } }),
  ])
  const endings = await phoneCallEndings(prisma, call.organizationId, [call.id])
  return { id: call.id, status: call.status, startedAt: call.answeredAt, endedAt: call.endedAt,
    endedFor: endings.get(call.id) ?? null,
    callerTranscriptAvailable: false, transcriptKind: 'assistant_generated_text',
    playbackVerified: false, truncated: entries.length > 256, entries: entries.slice(0, 256)
      .map(entry => ({ ...entry, role: 'assistant', source: 'ledger_openai_audio_transcript' })),
    transfer: transfer ? publicPhoneTransfer(transfer) : null }
}

export const readTeamPhoneUsage = (prisma: PrismaClient, actor: AuthorizedActionContext,
  month = new Date().toISOString().slice(0, 7)) =>
  readPhoneCallUsage(prisma, { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!, month })
