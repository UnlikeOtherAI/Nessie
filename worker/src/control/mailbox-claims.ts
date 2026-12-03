import { Prisma, type PrismaClient } from '@prisma/client'

const CLAIM_TIMEOUT_MS = 60_000

export type ClaimedMailboxMessage = {
  actorId: string | null
  actorType: string | null
  attempts: number
  basis: unknown
  disclosureSources: unknown
  body: string
  channelId: string | null
  claimedAt: Date
  correlationId: string | null
  /** Peer delegation's boundary for the receiving run; null from every other producer. */
  fromAgentId: string | null
  id: string
  organizationId: string
  originatingRunId: string | null
  planId: string | null
  planStepId: string | null
  peerDelegationDepth: number | null
  taskSetId: string | null
  taskSetControllerDeliveryId: string | null
  subject: string | null
  threadId: string | null
  toAgentId: string
  triggerDeliveryId: string | null
  uoaIdentity: unknown
  workflowRunId: string | null
  workflowStepRunId: string | null
}


export const claimNextMailboxMessage = async (
  prisma: PrismaClient,
  onlyMessageId?: string,
): Promise<ClaimedMailboxMessage | null> => {
  const rows = await prisma.$queryRaw<ClaimedMailboxMessage[]>(
    Prisma.sql`
      WITH next_message AS (
        SELECT amm.id
        FROM "agent_mailbox_messages" AS amm
        WHERE amm."status" = 'queued'::"MailboxMessageStatus"
          AND amm."visible_at" <= now()
          AND amm."to_agent_id" IS NOT NULL
          ${onlyMessageId ? Prisma.sql`AND amm.id = ${onlyMessageId}::uuid` : Prisma.empty}
        ORDER BY amm."visible_at" ASC, amm."created_at" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE "agent_mailbox_messages" AS amm
      SET
        "status" = 'processing'::"MailboxMessageStatus",
        "claimed_at" = now(),
        "attempts" = amm."attempts" + 1
      FROM next_message
      WHERE amm."id" = next_message."id"
      RETURNING
        amm."actor_id" AS "actorId",
        amm."actor_type" AS "actorType",
        amm."body" AS "body",
        amm."attempts" AS "attempts",
        amm."basis" AS "basis",
        amm."disclosure_sources" AS "disclosureSources",
        amm."channel_id" AS "channelId",
        amm."claimed_at" AS "claimedAt",
        amm."correlation_id" AS "correlationId",
        amm."from_agent_id" AS "fromAgentId",
        amm."id" AS "id",
        amm."organization_id" AS "organizationId",
        amm."originating_run_id" AS "originatingRunId",
        amm."plan_id" AS "planId",
        amm."plan_step_id" AS "planStepId",
        amm."peer_delegation_depth" AS "peerDelegationDepth",
        amm."task_set_id" AS "taskSetId",
        amm."task_set_controller_delivery_id" AS "taskSetControllerDeliveryId",
        amm."subject" AS "subject",
        amm."thread_id" AS "threadId",
        amm."to_agent_id" AS "toAgentId",
        amm."trigger_delivery_id" AS "triggerDeliveryId",
        amm."uoa_identity" AS "uoaIdentity",
        amm."workflow_run_id" AS "workflowRunId",
        amm."workflow_step_run_id" AS "workflowStepRunId"
    `,
  )

  return rows[0] ?? null
}

export const deadLetterMailboxMessage = async (
  prisma: Pick<PrismaClient, 'agentMailboxMessage'>,
  message: Pick<ClaimedMailboxMessage, 'attempts' | 'id'>,
): Promise<boolean> => {
  const result = await prisma.agentMailboxMessage.updateMany({
    where: {
      attempts: message.attempts,
      deliveredAt: null,
      id: message.id,
      status: 'processing',
    },
    data: {
      claimedAt: null,
      status: 'dead_letter',
    },
  })

  return result.count === 1
}

export const reclaimExpiredMailboxMessages = async (
  prisma: PrismaClient,
): Promise<number> => {
  const rows = await prisma.$executeRaw(
    Prisma.sql`
      UPDATE "agent_mailbox_messages"
      SET
        "status" = CASE
          WHEN "attempts" >= 3 THEN 'dead_letter'::"MailboxMessageStatus"
          ELSE 'queued'::"MailboxMessageStatus"
        END,
        "claimed_at" = NULL,
        "visible_at" = CASE
          WHEN "attempts" >= 3 THEN "visible_at"
          WHEN "attempts" = 1 THEN now() + interval '10 seconds'
          WHEN "attempts" = 2 THEN now() + interval '30 seconds'
          ELSE now() + interval '60 seconds'
        END
      WHERE "status" = 'processing'::"MailboxMessageStatus"
        AND "delivered_at" IS NULL
        AND "claimed_at" < ${new Date(Date.now() - CLAIM_TIMEOUT_MS)}
    `,
  )

  return Number(rows)
}
