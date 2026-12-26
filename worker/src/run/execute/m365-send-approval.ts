import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  getMicrosoftDraftForUser,
  MicrosoftDraftError,
  verifyToolApprovalProof,
} from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { effectiveUserIdOfActor, resolveRunTeamId } from '../pa-tools/access.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { hashJsonValue } from '../tool-util.js'
import { sourcesBeyondOutsideRecipient } from './disclosure-basis.js'
import type { RunContext } from './types.js'

const FrozenDraftSendSchema = z.object({
  mode: z.literal('draft'),
  connectionId: z.string().uuid(),
  draftId: z.string().uuid(),
  expectedFingerprint: z.string().min(1),
  reviewed: z.object({
    bcc: z.array(z.string()),
    body: z.string(),
    cc: z.array(z.string()),
    subject: z.string(),
    to: z.array(z.string()),
  }).strict(),
}).strict()

const FrozenDirectSendSchema = z.object({
  mode: z.literal('direct'),
  accountId: z.string().uuid().optional(),
  attachmentIds: z.array(z.string()).optional(),
  documentIds: z.array(z.string()).optional(),
  forwardedAttachments: z.array(z.unknown()).optional(),
  bcc: z.array(z.string()).optional(),
  body: z.string(),
  cc: z.array(z.string()).optional(),
  format: z.enum(['plain', 'rich']).optional(),
  inReplyTo: z.string().optional(),
  replyToThreadId: z.string().optional(),
  subject: z.string(),
  to: z.array(z.string()).min(1),
}).passthrough()

export const FrozenM365SendArgsSchema = z.discriminatedUnion('mode', [
  FrozenDraftSendSchema,
  FrozenDirectSendSchema,
])

type FrozenM365SendArgs = z.infer<typeof FrozenM365SendArgsSchema>

const canonicalDirectSendPayload = (input: {
  attachmentIds?: unknown
  bcc?: unknown
  body?: unknown
  cc?: unknown
  documentIds?: unknown
  format?: unknown
  forwardedAttachments?: unknown
  inReplyTo?: unknown
  replyToThreadId?: unknown
  subject?: unknown
  to?: unknown
}) => ({
  attachmentIds: input.attachmentIds ?? null,
  bcc: input.bcc ?? null,
  body: input.body ?? null,
  cc: input.cc ?? null,
  documentIds: input.documentIds ?? null,
  format: input.format ?? null,
  forwardedAttachments: input.forwardedAttachments ?? null,
  inReplyTo: input.inReplyTo ?? null,
  replyToThreadId: input.replyToThreadId ?? null,
  subject: input.subject ?? null,
  to: input.to ?? null,
})

const ApprovalResumeSchema = z.object({ args: FrozenM365SendArgsSchema }).passthrough()

export class M365ApprovalResumeError extends Error {
  constructor() {
    super('This approval is no longer bound to a valid Microsoft 365 email send.')
    this.name = 'M365ApprovalResumeError'
  }
}

const externalDisclosureSources = (context: RunContext, userId: string): string[] =>
  sourcesBeyondOutsideRecipient(context.consumedSources, {
    agentId: context.agent.id,
    channelId: context.channel.id,
    correspondence: { scopeId: userId, scopeType: 'user' },
  }).map((scope) => `${scope.scopeType}:${scope.scopeId}`)

/** Enforce two-key Microsoft mailbox access (`mailboxAgentAccess`) at the approval boundary. */
const hasTwoKeyMicrosoftAccess = async (
  prisma: PrismaClient,
  input: { agentId: string; connectionId: string; organizationId: string; ownerUserId: string; teamId: string },
): Promise<boolean> => Boolean(await prisma.commsConnection.findFirst({
  where: {
    id: input.connectionId,
    organizationId: input.organizationId,
    ownerUserId: input.ownerUserId,
    teamId: input.teamId,
    provider: 'microsoft',
    mailboxAgentAccess: { some: { agentId: input.agentId, ownerUserId: input.ownerUserId } },
  },
  select: { id: true },
}))

/** Freeze a Microsoft 365 draft or direct compose payload at the approval boundary. */
export const freezeM365SendApproval = async (
  prisma: PrismaClient,
  context: RunContext,
  actorContext: AuthorizedActionContext,
  args: Record<string, unknown>,
): Promise<{ args: FrozenM365SendArgs; contextExtra: Record<string, unknown> }> => {
  const userId = effectiveUserIdOfActor(actorContext)
  if (!userId) throw new M365ApprovalResumeError()
  context.consumedSources.add({ scopeId: userId, scopeType: 'user' })

  const draftId = typeof args.draftId === 'string' ? args.draftId : null
  if (draftId) {
    const teamId = resolveRunTeamId({ actorContext, channel: context.channel })
    const draft = await getMicrosoftDraftForUser(prisma, {
      draftActionId: draftId,
      organizationId: context.channel.organizationId,
      teamId,
      userId,
    }, { encryptionSecret: resolveWorkerAtRestKeyRing() })
    if (draft.action.state !== 'draft') {
      throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE')
    }
    if (!await hasTwoKeyMicrosoftAccess(prisma, {
      agentId: context.agent.id,
      connectionId: draft.action.connectionId,
      organizationId: context.channel.organizationId,
      ownerUserId: userId,
      teamId,
    })) {
      throw new M365ApprovalResumeError()
    }
    return {
      args: {
        mode: 'draft',
        connectionId: draft.action.connectionId,
        draftId,
        expectedFingerprint: draft.action.contentFingerprint,
        reviewed: {
          bcc: draft.bcc,
          body: draft.body,
          cc: draft.cc,
          subject: draft.subject,
          to: draft.to,
        },
      },
      contextExtra: { externalDisclosureSources: externalDisclosureSources(context, userId) },
    }
  }

  const parsedDirect = FrozenDirectSendSchema.safeParse({ mode: 'direct', ...args })
  if (!parsedDirect.success) throw new M365ApprovalResumeError()
  return {
    args: parsedDirect.data,
    contextExtra: { externalDisclosureSources: externalDisclosureSources(context, userId) },
  }
}

export const resolveFrozenM365SendApproval = async (
  prisma: PrismaClient,
  context: RunContext,
  actorContext: AuthorizedActionContext,
  args: Record<string, unknown>,
): Promise<{
  authorizationArgs: FrozenM365SendArgs
  executionArgs: Record<string, unknown>
} | null> => {
  const approval = actorContext.approval
  if (!approval?.approvalId || !approval.approvalProof) return null
  const userId = effectiveUserIdOfActor(actorContext)
  if (!userId) throw new M365ApprovalResumeError()
  const row = await prisma.approvalRequest.findFirst({
    select: { continuationToken: true, resumeState: true },
    where: {
      action: 'tool.invoke',
      agentId: context.agent.id,
      continuationToken: approval.approvalProof,
      id: approval.approvalId,
      organizationId: context.channel.organizationId,
      proofConsumedAt: null,
      requiredApproverUserId: userId,
      resolverId: userId,
      status: 'approved',
      toolName: 'm365_send',
    },
  })
  const frozen = row && ApprovalResumeSchema.safeParse(row.resumeState)
  if (!row || !frozen?.success) throw new M365ApprovalResumeError()
  const value = frozen.data.args
  if (value.mode === 'draft') {
    const reqDraftId = typeof args.draftId === 'string' ? args.draftId : null
    const reqAccountId = typeof args.accountId === 'string' ? args.accountId : null
    const reqFingerprint = typeof args.expectedFingerprint === 'string' ? args.expectedFingerprint : null
    if (
      reqDraftId !== value.draftId
      || (reqAccountId && reqAccountId !== value.connectionId)
      || (reqFingerprint && reqFingerprint !== value.expectedFingerprint)
    ) {
      throw new M365ApprovalResumeError()
    }
  } else {
    const reqDraftId = typeof args.draftId === 'string' ? args.draftId : null
    const reqAccountId = typeof args.accountId === 'string' ? args.accountId : null
    if (reqDraftId || (reqAccountId && value.accountId && reqAccountId !== value.accountId)) {
      throw new M365ApprovalResumeError()
    }
  }
  const verified = await verifyToolApprovalProof(prisma, {
    approvalId: approval.approvalId,
    argsHash: hashJsonValue(value),
    continuationRunId: context.run.id,
    organizationId: context.channel.organizationId,
    proof: approval.approvalProof,
    toolName: 'm365_send',
  })
  if (!verified) throw new M365ApprovalResumeError()
  if (value.mode === 'draft') {
    return {
      authorizationArgs: value,
      executionArgs: {
        accountId: value.connectionId,
        draftId: value.draftId,
        expectedFingerprint: value.expectedFingerprint,
      },
    }
  }
  const executionArgs: Record<string, unknown> = { ...value }
  delete executionArgs.mode
  return {
    authorizationArgs: value,
    executionArgs,
  }
}

export const hasConsumedM365SendApproval = async (
  context: BuiltinToolRuntimeContext,
  input: {
    connectionId: string
    directArgs?: {
      attachmentIds?: unknown
      bcc?: unknown
      body?: unknown
      cc?: unknown
      documentIds?: unknown
      format?: unknown
      forwardedAttachments?: unknown
      inReplyTo?: unknown
      replyToThreadId?: unknown
      subject?: unknown
      to?: unknown
    }
    draftId?: string
    expectedFingerprint?: string
  },
  ownerUserId: string,
): Promise<boolean> => {
  const proof = context.actorContext.approval
  if (!proof?.approvalId || !proof.approvalProof) return false
  const row = await context.prisma.approvalRequest.findFirst({
    where: {
      id: proof.approvalId,
      continuationToken: proof.approvalProof,
      action: 'tool.invoke',
      organizationId: context.channel.organizationId,
      agentId: context.agentId,
      toolName: 'm365_send',
      status: 'approved',
      proofConsumedAt: { not: null },
      requiredApproverUserId: ownerUserId,
      resolverId: ownerUserId,
    },
    select: { runId: true, resumeState: true, argsHash: true },
  })
  const frozen = row && ApprovalResumeSchema.safeParse(row.resumeState)
  if (!row?.runId || !frozen?.success) return false
  const value = frozen.data.args
  if (hashJsonValue(value) !== row.argsHash) return false
  if (value.mode === 'draft') {
    if (value.connectionId !== input.connectionId || value.draftId !== input.draftId
      || (input.expectedFingerprint && value.expectedFingerprint !== input.expectedFingerprint)) {
      return false
    }
  } else {
    if (input.draftId || !input.directArgs) return false
    if (value.accountId && value.accountId !== input.connectionId) return false
    const expectedHash = hashJsonValue(canonicalDirectSendPayload(value))
    const actualHash = hashJsonValue(canonicalDirectSendPayload(input.directArgs))
    if (expectedHash !== actualHash) {
      return false
    }
  }
  const run = await context.prisma.run.findUnique({
    where: { id: context.run.id },
    select: { continuationOfRunId: true },
  })
  if (run?.continuationOfRunId !== row.runId) return false
  return hasTwoKeyMicrosoftAccess(context.prisma, {
    agentId: context.agentId,
    connectionId: input.connectionId,
    organizationId: context.channel.organizationId,
    ownerUserId,
    teamId: resolveRunTeamId(context),
  })
}
