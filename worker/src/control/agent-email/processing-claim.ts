import { Prisma, type AgentMailbox, type PrismaClient } from '@prisma/client'
import type { QueueRetryAfterError } from '@nessie/runtime'
import { mailboxExecutionOrigin } from './authority.js'

export const MAX_ATTEMPTS = 5
export const LEASE_MS = 120_000

export type Claim = { messageId: string; version: number; leaseToken: string }
/** Screening reads mail still waiting in `screening`; indexing and admission read the Inbox. */
export type ProcessingStage = 'screen' | 'index' | 'admission'
const STAGE_FOLDER: Record<ProcessingStage, 'screening' | 'inbox'> = {
  screen: 'screening', index: 'inbox', admission: 'inbox',
}

/** Conditional source row lock is shared by folder actions and all result writes. */
export const withLiveEmailClaim = async <T>(
  prisma: PrismaClient, claim: Claim, fn: (tx: Prisma.TransactionClient) => Promise<T>,
  folder: 'screening' | 'inbox' = 'inbox',
): Promise<T | null> => prisma.$transaction(async (tx) => {
  const live = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT m.id FROM email_messages m JOIN email_message_processing p ON p.message_id = m.id
    WHERE m.id = ${claim.messageId}::uuid AND m.folder = ${folder} AND m.deleted_at IS NULL
      AND m.processing_version = ${claim.version} AND p.version = ${claim.version}
      AND p.lease_token = ${claim.leaseToken}::uuid AND p.lease_until > now()
    FOR UPDATE OF m, p
  `)
  return live.length ? fn(tx) : null
})

const stateFields = (stage: ProcessingStage) => ({
  state: `${stage}State` as const, attempts: `${stage}Attempts` as const,
})

export const deferAuthority = async (
  prisma: PrismaClient, claim: Claim, stage: ProcessingStage, attempts: number, error: QueueRetryAfterError,
) => withLiveEmailClaim(prisma, claim, tx => tx.emailMessageProcessing.update({
  where: { messageId: claim.messageId }, data: {
    [stateFields(stage).state]: 'pending', [stateFields(stage).attempts]: Math.max(0, attempts - 1),
    nextAttemptAt: new Date(Date.now() + error.delayMs), lastError: error.reason ?? 'email_authority_unavailable',
    leaseToken: null, leaseUntil: null,
  },
}), STAGE_FOLDER[stage])

export const retryState = async (prisma: PrismaClient, claim: Claim, stage: ProcessingStage, attempts: number) => {
  await withLiveEmailClaim(prisma, claim, async (tx) => tx.emailMessageProcessing.update({
    where: { messageId: claim.messageId }, data: {
      [stateFields(stage).state]: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
      nextAttemptAt: new Date(Date.now() + (attempts >= MAX_ATTEMPTS ? 6 * 60 * 60_000
        : Math.min(15 * 60_000, 10_000 * 2 ** attempts))),
      lastError: `${stage}_provider_unavailable`,
    },
  }), STAGE_FOLDER[stage])
}

/** Provider spend is billed to the person who turned receiving on, never to a correspondent. */
export const processingUsage = (
  mailbox: Pick<AgentMailbox, 'agentId' | 'channelId' | 'organizationId' | 'teamId' | 'inferenceOrigin'
    | 'principalUserId' | 'createdByUserId'>,
  input: { threadId: string; claim: Claim; component: string },
) => {
  const { origin, authorizerId } = mailboxExecutionOrigin(mailbox)
  return {
    actorId: mailbox.agentId, actorType: 'service' as const, agentId: mailbox.agentId,
    channelId: mailbox.channelId, organizationId: mailbox.organizationId, teamId: mailbox.teamId,
    threadId: input.threadId, userId: authorizerId,
    ...(origin ? { uoaIdentity: origin.uoaIdentity } : {}),
    systemComponent: input.component, requestId: `email-processing:${input.claim.messageId}:${input.claim.version}`,
  }
}
