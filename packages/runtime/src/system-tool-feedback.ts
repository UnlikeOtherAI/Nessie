import { createHash, randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  SYSTEM_TOOL_FEEDBACK_EMBED_TOPIC,
  SystemToolFeedbackInputSchema, redactDetectedSecrets,
} from '@nessie/schemas'
import type { AuthorizedActionContext, SystemToolFeedbackInput } from '@nessie/schemas'

export const systemToolFeedbackContent = (report: SystemToolFeedbackInput): string =>
  [report.title, report.expected, report.discovered, report.effort,
    report.tools.join(', '), report.suggestedFix ?? ''].join('\n\n')

export type SystemToolFeedbackSource = {
  organizationId: string; teamId: string | null; agentId: string; userId: string | null;
  runId: string | null; voiceSessionId?: string; callId: string; actorContext: AuthorizedActionContext;
}

/** Only product usability prose is accepted; provenance is never model-authored. */
export const saveSystemToolFeedback = async (
  prisma: PrismaClient, input: unknown, source: SystemToolFeedbackSource,
): Promise<void> => {
  const parsed = SystemToolFeedbackInputSchema.parse(input)
  const report = SystemToolFeedbackInputSchema.parse(Object.fromEntries(Object.entries(parsed)
    .map(([key, value]) => [key, Array.isArray(value)
      ? value.map(redactDetectedSecrets) : typeof value === 'string' ? redactDetectedSecrets(value) : value])))
  if (!source.callId || (!source.runId && !source.voiceSessionId)) {
    throw new Error('Feedback requires a durable execution and tool call identity.')
  }
  const id = randomUUID()
  const content = systemToolFeedbackContent(report)
  const hash = createHash('sha256').update(content).digest('hex')
  const key = `${source.runId ? `run:${source.runId}` : `voice:${source.voiceSessionId}`}:${source.callId}`
  const actorContext = {
    actor: { actorId: source.actorContext.actor.actorId, actorType: source.actorContext.actor.actorType },
    tenant: source.actorContext.tenant,
    actionContext: {
      requestId: `system-tool-feedback:${id}`,
      ...(source.actorContext.actionContext.effectiveUserId
        ? { effectiveUserId: source.actorContext.actionContext.effectiveUserId } : {}),
      ...(source.actorContext.actionContext.uoaIdentity
        ? { uoaIdentity: source.actorContext.actionContext.uoaIdentity } : {}),
    },
  }
  await prisma.$transaction(async (tx) => {
    const inserted = await tx.$executeRaw(Prisma.sql`
      INSERT INTO system_tool_feedback (id, organization_id, team_id, agent_id, run_id, user_id,
        voice_session_id, tool_call_id, title, expected, discovered, effort, tools, suggested_fix, content_hash, embedding_origin)
      VALUES (${id}::uuid, ${source.organizationId}::uuid, ${source.teamId}::uuid,
        ${source.agentId}::uuid, ${source.runId}::uuid,
        ${source.userId}::uuid, ${source.voiceSessionId ?? null}::uuid, ${key}, ${report.title}, ${report.expected},
        ${report.discovered}, ${report.effort}, ${report.tools}::text[], ${report.suggestedFix ?? null}, ${hash},
        ${JSON.stringify(actorContext)}::jsonb)
      ON CONFLICT (tool_call_id) DO NOTHING
    `)
    if (inserted) await enqueueQueueJob(tx, {
      topic: SYSTEM_TOOL_FEEDBACK_EMBED_TOPIC,
      idempotencyKey: `system-tool-feedback:${id}`,
      maxAttempts: 10,
      payload: {
        reportId: id,
      },
    })
  })
}
