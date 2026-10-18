import type { PrismaClient } from '@prisma/client'
import { isJsonRecord, extractTriggerLaunchOrigin } from '@nessie/runtime'
import { AuthorizedActionContextSchema, EmailTriggerSourceSchema, EmailTriggerReplyScopeSchema } from '@nessie/schemas'
import { readMailboxArrivalHeaders } from '@nessie/agent-mail'
import { requireEmailReplyOwner, readEmailReplyAccount, resolveEmailReplyScope, emailReplyScopeHash,
  EmailTriggerReplyError } from '@nessie/team-admin'
import { mailboxEndpointsFor, mailboxDialOptions } from '@nessie/team-admin'
import { readEmailReplyProviderFacts } from '@nessie/team-admin'
import { resolveWorkerAtRestKeyRing } from '../at-rest-key-ring.js'

type Trigger = { id: string; config: unknown }
/** Server transport seam; live callers keep the vetted DNS/TLS provider reader. Never accepted in event payloads. */
export type EmailArrivalReadDeps = { humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission; encryptionSecret?: Parameters<typeof mailboxEndpointsFor>[2];
  readHeaders?: typeof readMailboxArrivalHeaders }

/** Mail content remains at the provider; matching uses only parsed, live From/header facts. */
export const emailArrivalSenderFacts = async (prisma: PrismaClient,
  input: { payload: Record<string, unknown>; organizationId: string; teamId: string; userId: string },
  deps: EmailArrivalReadDeps = {},
): Promise<Array<{ uid?: number; from: string | null; normal: boolean }>> => {
  const payload = input.payload
  const id = String(payload['connectionId'])
  const encryptionSecret = deps.encryptionSecret ?? resolveWorkerAtRestKeyRing()
  if (payload['source'] === 'mailbox') {
    const mailbox = await prisma.mailboxConnection.findFirst({ where: { id, organizationId: input.organizationId,
      ownerUserId: input.userId, teamId: null, ownershipRevision: Number(payload['ownershipRevision']), status: 'active' } })
    if (!mailbox || typeof payload['folder'] !== 'string') throw new EmailTriggerReplyError()
    const endpoints = await mailboxEndpointsFor(prisma, mailbox, encryptionSecret)
    const headers = await (deps.readHeaders ?? readMailboxArrivalHeaders)(endpoints, { folder: payload['folder'],
      uidFrom: Number(payload['uidFrom']), uidUntil: Number(payload['uidUntil']),
      uidValidity: Number(payload['uidValidity']) }, mailboxDialOptions())
    return headers.map(header => ({ uid: header.uid, from: header.from, normal: header.classification === 'normal' }))
  }
  if (payload['provider'] !== 'google' || typeof payload['messageId'] !== 'string') throw new EmailTriggerReplyError()
  if (typeof payload['threadId'] !== 'string') throw new EmailTriggerReplyError()
  const parsed = await readEmailReplyProviderFacts(prisma, input, id,
    { messageId: payload['messageId'], threadId: payload['threadId'] }, { encryptionSecret })
  return [{ from: parsed.fromAddressCount === 1 ? parsed.fromAddress : null, normal: parsed.classification === 'normal' }]
}

export const readScopedEmailWatch = async (prisma: PrismaClient, trigger: Trigger,
  payload: Record<string, unknown>) => {
  const config = trigger.config
  const source = EmailTriggerSourceSchema.safeParse(isJsonRecord(config) ? config['emailSource'] : null)
  if (!source.success || !source.data.senderAccount) return null
  const origin = extractTriggerLaunchOrigin(config)
  if (!origin || source.data.account.id !== payload['connectionId']) return null
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: origin.userId },
    tenant: { organizationId: origin.organizationId, teamId: origin.teamId },
    actionContext: { requestId: trigger.id, uoaIdentity: origin.uoaIdentity } })
  try {
    const owner = await requireEmailReplyOwner(prisma, actor)
    const sender = await readEmailReplyAccount(prisma, owner, source.data.senderAccount, false)
    const consent = await prisma.emailTriggerReplyConsent.findFirst({ where: { triggerId: trigger.id,
      ownerUserId: owner.userId, organizationId: owner.organizationId, teamId: owner.teamId,
      approvedAt: { not: null }, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    } })
    let approved = false
    if (consent) {
      const scope = EmailTriggerReplyScopeSchema.parse(consent.scope)
      const fresh = await resolveEmailReplyScope(prisma, owner, trigger.id, {
        senderAccount: scope.senderAccount, ...(scope.projectId ? { projectId: scope.projectId } : {}),
      })
      const observedAt = typeof payload['observedAt'] === 'string' ? new Date(payload['observedAt']) : null
      approved = emailReplyScopeHash(fresh.scope) === consent.scopeHash
        && observedAt !== null && Number.isFinite(observedAt.getTime()) && observedAt >= consent.approvedAt!
    }
    return { address: sender.address, approved, scopeHash: approved ? consent!.scopeHash : undefined }
  } catch (error) { if (error instanceof EmailTriggerReplyError) return null; throw error }
}

/** Partition one receipt, preserving unmatched mail for the owner's existing notification policies. */
export const emailReceiptPayloads = (payload: Record<string, unknown>,
  facts: Array<{ uid?: number; from: string | null; normal: boolean }>,
  include: (fact: { uid?: number; from: string | null; normal: boolean }) => boolean,
): Record<string, unknown>[] => facts.filter(include).map(fact => fact.uid === undefined ? payload
  : { ...payload, uidFrom: fact.uid, uidUntil: fact.uid + 1 })
