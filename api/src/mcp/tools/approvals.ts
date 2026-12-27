import { htmlToText } from '@nessie/agent-mail'
import { canUseTeamSection } from '@nessie/db'
import { AgentCoreConflictError } from '@nessie/knowledge'
import { AgentEditAuthorityError, createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { APPROVAL_ACTIONS, buildPage, decodeKeysetCursor, isFinanceProposalApprovalAction, ReconcileAgentCoreDocumentBodySchema } from '@nessie/schemas'
import { mapApprovalRequest } from '@nessie/team-admin'
import type { AgentAccessScope, ApprovalRequest, Prisma } from '@prisma/client'
import { z } from 'zod'
import { readableKnowledgePageVersion } from '../../routes/knowledge-base-file-access.js'
import { APPROVAL_RESOLVE_ERROR_MAP } from '../../services/approval-resolve-errors.js'
import { approvalDecisionRefusal } from '../../services/approval-eligibility.js'
import { type PairedCoreDecision, AgentCoreReconcileError } from '../../services/agent-core-reconcile.js'
import { pairedApprovalWhere } from '../../services/approval-visibility.js'
import { resolveApprovalRequest } from '../../services/approvals.js'
import { readOutreachApprovalReview } from '../../services/comms/outreach/approval-review.js'
import { pairedApprovalActorWithRoles, pairedApprovalPerson, PairedApprovalAuthorityError } from '../../services/mcp-agent/approval-authority.js'
import { recheckAgentTeamAccess } from '../../services/mcp-agent/agent-write-access.js'
import { approvalPolicyAllows } from '../../services/paired-approval-decision.js'
import { publicationReviewSchema } from '../../services/approval-publication-receipt.js'
import { ticketCodingDecisionCurrent } from '../../services/ticket-coding-decision-review.js'
import { requireScopes } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { platformSkillApprovalTools, skillApprovalScopes } from './approval-platform-skills.js'
import { coreDraftApprovals } from './approval-core-drafts.js'
import { admitMcpDocument } from './document-access.js'

const listName = 'nessie_approvals_list'
const getName = 'nessie_approval_get'
const decideName = 'nessie_approval_decide'
const reconcileName = 'nessie_agent_core_reconcile'

export const approvalToolScopes = new Map<string, AgentAccessScope[]>([
  ...skillApprovalScopes,
  [listName, ['approvals_read']], [getName, ['approvals_read']],
  [decideName, ['approvals_write']], [reconcileName, ['approvals_write', 'agents_write']],
])

const notFound = { status: 404, code: 'NOT_FOUND', error: 'Approval not found.' }
const denied = { status: 403, code: 'APPROVAL_AUTHORITY_DENIED',
  error: 'This connection can no longer decide or read approvals for this person and team.' }

const withPerson = async <T>(
  context: McpToolContext, tool: string, work: (admitted: McpToolContext) => Promise<T>,
) => {
  const scopes = approvalToolScopes.get(tool)!
  requireScopes(context.scopes, ...scopes)
  if (!pairedApprovalPerson(context.actorContext)) return denied
  const humanAuthority = context.humanAuthority ?? createUoaHumanAdmission(context.prisma)
  const current = await recheckAgentTeamAccess(context.prisma, context.actorContext, ...scopes)
  if (!current) return denied
  const { actorContext, decision } = await prepareActorHumanAuthority(humanAuthority, current, { fresh: true })
  if (decision.status === 'unavailable') {
    return { status: 503, code: 'AUTHORIZATION_UNAVAILABLE', error: 'Your team access could not be verified.' }
  }
  const actor = actorContext && decision.status === 'allowed' && pairedApprovalActorWithRoles(actorContext, decision)
  return actor ? work({ ...context, actorContext: actor, humanAuthority }) : denied
}

const mayResolve = async ({ prisma, actorContext }: McpToolContext, row: ApprovalRequest) =>
  !await approvalDecisionRefusal(prisma, row, actorContext)
  && await approvalPolicyAllows(prisma, actorContext, row, 'resolve')

const eligible = async (context: McpToolContext, row: ApprovalRequest) =>
  row.status === 'pending' && row.expiresAt > new Date() && await mayResolve(context, row)

const decisionError = (code: keyof typeof APPROVAL_RESOLVE_ERROR_MAP) => {
  const { code: status, message: error } = APPROVAL_RESOLVE_ERROR_MAP[code]
  return { status, code, error }
}

const canDecideFromMcp = ({ prisma, actorContext }: McpToolContext, row: ApprovalRequest) =>
  row.action !== APPROVAL_ACTIONS.platformSkillPublish && (row.action !== APPROVAL_ACTIONS.ticketCodingDecision
    || ticketCodingDecisionCurrent(prisma, row, actorContext, 'read'))

const list = async (context: McpToolContext, input: Record<string, unknown>) => {
  const { prisma, actorContext } = context
  const userId = actorContext.actor.actorId
  const cursor = decodeKeysetCursor(input.cursor as string | undefined)
  const limit = (input.limit as number | undefined) ?? 25
  const now = new Date()
  const recent: Prisma.ApprovalRequestWhereInput[] = input.includeRecentlyDecided
    ? [{ status: { in: ['approved', 'rejected'] }, resolverId: userId,
      resolvedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }] : []
  const rows = await prisma.approvalRequest.findMany({ where: {
    organizationId: actorContext.tenant.organizationId,
    AND: [pairedApprovalWhere(actorContext), ...(cursor ? [{ OR: [
      { createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } },
    ] }] : [])],
    OR: [{ status: 'pending', expiresAt: { gt: now }, requesterId: { not: userId } },
      ...recent],
  }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const approvals = []
  for (const row of rows) {
    if (!await approvalPolicyAllows(prisma, actorContext, row, 'read')) continue
    const isEligible = await eligible(context, row)
    if (!isEligible && row.status === 'pending') continue
    const canDecide = isEligible && await canDecideFromMcp(context, row)
    approvals.push({ ...mapApprovalRequest(row), context: undefined, canDecide })
    if (approvals.length > limit) break
  }
  const drafts = await coreDraftApprovals(context, actorContext)
  const combined = [...approvals, ...drafts.filter(draft => !cursor
    || draft.createdAt < cursor.createdAt.toISOString()
    || (draft.createdAt === cursor.createdAt.toISOString() && draft.id < cursor.id))]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  const page = buildPage({ hasCursor: Boolean(cursor), limit,
    rows: combined.slice(0, limit + 1).map(row => ({ ...row, createdAt: new Date(row.createdAt) })),
  })
  return { approvals: page.data, nextCursor: page.meta.nextCursor }
}

const find = ({ prisma, actorContext }: McpToolContext, id: string) => prisma.approvalRequest.findFirst({
  where: { id, organizationId: actorContext.tenant.organizationId, AND: [pairedApprovalWhere(actorContext)] },
})

const get = async (context: McpToolContext, id: string) => {
  const row = await find(context, id)
  if (!row) {
    const [draft] = await coreDraftApprovals(context, context.actorContext, id)
    return draft ? { approval: draft } : notFound
  }
  if (!await approvalPolicyAllows(context.prisma, context.actorContext, row, 'read')) return notFound
  const isEligible = await eligible(context, row)
  if (!isEligible && row.resolverId !== context.actorContext.actor.actorId) return notFound
  const canDecide = isEligible && await canDecideFromMcp(context, row)
  const approval = mapApprovalRequest(row)
  if (isFinanceProposalApprovalAction(row.action)) {
    const reviewed = await context.approvalRuntime?.finance?.read(context.actorContext, row)
    if (!reviewed || 'error' in reviewed) return reviewed ?? notFound
    return { approval: { ...approval, canDecide, ...reviewed } }
  }
  if (row.action === APPROVAL_ACTIONS.clientsBatchSend && canDecide) {
    const outreachReview = await readOutreachApprovalReview(context.prisma, row.context, context.actorContext)
    return { approval: { ...approval, canDecide, outreachReview } }
  }
  const review = publicationReviewSchema.safeParse(approval.context)
  if (!review.success) return { approval: { ...approval, canDecide } }
  const { pageId, versionId } = review.data
  const page = await admitMcpDocument(context, pageId, 'read')
  const version = 'error' in page || !context.knowledge ? null
    : await readableKnowledgePageVersion(context.knowledge, row.organizationId, page.viewer, pageId, versionId)
  const matchesRevision = version && (version.draftRevision ?? 0) === (review.data.draftRevision ?? 0)
  return { approval: { ...approval, canDecide: canDecide && Boolean(matchesRevision), draft: matchesRevision ? {
    versionId: version.id, versionNumber: version.versionNumber, authorType: version.authorType,
    summary: htmlToText(version.body).slice(0, 2000) || null,
  } : null } }
}

const reconcile = async (
  context: McpToolContext, agentId: string,
  body: z.infer<typeof ReconcileAgentCoreDocumentBodySchema>, paired: PairedCoreDecision,
) => {
  if (!context.approvalRuntime) {
    return { status: 503, code: 'APPROVALS_UNAVAILABLE', error: 'Approval decisions are unavailable.' }
  }
  if (typeof context.prisma.teamSectionRule?.findMany === 'function'
    && !await canUseTeamSection(context.prisma, context.actorContext, 'admin')) {
    return { status: 403, code: 'TEAM_SECTION_DENIED', error: 'You do not have access to Admin in the selected team.' }
  }
  try {
    const changed = await context.approvalRuntime.reconcile(context.actorContext, agentId, body, paired)
    if (changed === null) return notFound
    return { status: 'reconciled', changed }
  } catch (error) {
    if (error instanceof PairedApprovalAuthorityError || error instanceof AgentEditAuthorityError) {
      return { status: 403, code: error.code, error: error.message }
    }
    if (error instanceof AgentCoreConflictError || error instanceof AgentCoreReconcileError) {
      return { status: 409, code: error.code, error: error.message }
    }
    throw error
  }
}

const decide = async (context: McpToolContext, input: Record<string, unknown>) => {
  const id = input.approvalId as string
  const expectedVersionId = input.expectedVersionId as string | undefined
  const approve = input.decision === 'approve'
  const row = await find(context, id)
  if (!row) {
    const [draft] = await coreDraftApprovals(context, context.actorContext, id)
    if (!draft) return notFound
    if (expectedVersionId && expectedVersionId !== draft.id) {
      return { status: 409, code: 'AGENT_CORE_STALE', error: 'Review the current instruction draft.' }
    }
    return reconcile(context, draft.agentId, { pageId: draft.pageId, role: draft.role,
      expectedPublishedVersionId: draft.expectedPublishedVersionId, expectedLatestVersionId: draft.id,
      expectedDraftRevision: input.expectedDraftRevision as number | undefined,
      action: approve ? 'publish_draft' : 'keep_published' }, { entryPoint: 'approval', note: input.note as string | undefined })
  }
  if (row.action === APPROVAL_ACTIONS.platformSkillPublish) return denied
  const resolution = approve ? 'approved' : 'rejected'
  if (isFinanceProposalApprovalAction(row.action)) {
    const finance = context.approvalRuntime?.finance
    if (!finance) return { status: 503, code: 'APPROVALS_UNAVAILABLE', error: 'Finance decisions are unavailable.' }
    if (!await mayResolve(context, row)) return denied
    if (row.status === 'expired') return decisionError('EXPIRED')
    if (row.status !== 'pending') return decisionError('ALREADY_RESOLVED')
    if (row.expiresAt <= new Date()) return decisionError('EXPIRED')
    const result = await finance.decide(context.actorContext, row, {
      resolution, intentHash: input.expectedIntentHash as string | undefined,
      confirmation: input.financeConfirmation, note: input.note as string | undefined,
    })
    if (!('error' in result)) {
      const updated = await find(context, id)
      if (updated) {
        await context.approvalRuntime?.announce(context.actorContext, mapApprovalRequest(updated), resolution)
      }
    }
    return result
  }
  const result = await resolveApprovalRequest(context.prisma, id, context.actorContext, resolution,
    input.note as string | undefined, context.humanAuthority, context.approvalRuntime?.effects,
    input.outreachRevision === undefined ? undefined : { expectedRevision: input.outreachRevision as number },
    { expectedVersionId, files: context.fileService ?? undefined })
  if (!result) return notFound
  if ('error' in result && result.error) {
    if (result.expiredNow) {
      await context.approvalRuntime?.announce(context.actorContext, result.approval, 'expired')
    }
    const error = result.error === 'DOCUMENT_REVIEW_REQUIRED' && result.approval.documentPublicationOutcome === 'changed'
      ? 'APPROVAL_VERSION_CONFLICT' : result.error
    return decisionError(error)
  }
  await context.approvalRuntime?.announce(context.actorContext, result.approval, resolution)
  return { approval: { ...result.approval, context: undefined } }
}

const id = z.string().uuid()
const reconcileSchema = ReconcileAgentCoreDocumentBodySchema.extend({
  agentId: id, action: z.enum(['use_draft', 'keep_published']),
})
const approvalId = id.describe('The approval ID from nessie_approvals_list.')

export const approvalTools = (): McpToolDefinition[] => [
  ...platformSkillApprovalTools(withPerson),
  { name: listName, title: 'List approvals waiting for you', effect: 'read', openWorld: false,
    description: 'List approvals you can decide in the selected team, including agent instruction drafts. '
      + 'Optionally include decisions you made in the last seven days.',
    inputSchema: { includeRecentlyDecided: z.boolean().optional(), cursor: z.string().optional(),
      limit: z.number().int().min(1).max(50).optional() },
    run: (context, input) => withPerson(context, listName, current => list(current, input)),
  },
  { name: getName, title: 'Read an approval', effect: 'read', openWorld: true,
    description: 'Read the request, requester, status and reviewed target. Use its version ID when deciding.',
    inputSchema: { approvalId },
    run: (context, input) => withPerson(context, getName, current => get(current, input.approvalId as string)),
  },
  { name: decideName, title: 'Approve or decline a request', effect: 'write', openWorld: true,
    description: 'Decide an approval on the connected person’s behalf. Approval can release an external action. '
      + 'Read the request and have the person choose before calling.',
    inputSchema: { approvalId, decision: z.enum(['approve', 'decline']), note: z.string().max(2000).optional(),
      expectedVersionId: id.optional(),
      expectedDraftRevision: z.number().int().nonnegative().optional()
        .describe('The draft revision returned when reviewing an agent instruction.'),
      outreachRevision: z.number().int().positive().optional(),
      expectedIntentHash: z.string().regex(/^[a-f0-9]{64}$/).optional()
        .describe('The intent hash returned for a Finance proposal.'),
      financeConfirmation: z.record(z.string(), z.unknown()).optional()
        .describe('The declaration or reviewed provider preparation required by a Finance proposal.') },
    run: (context, input) => withPerson(context, decideName, current => decide(current, input)),
  },
  { name: reconcileName, title: 'Choose an agent instruction version', effect: 'write', openWorld: false,
    description: 'Use the reviewed draft of AGENTS.md or personality.md, or keep the published text. '
      + 'Both version IDs and the reviewed draft revision must still match. Have the person choose before calling.',
    inputSchema: reconcileSchema.shape,
    run: (context, input) => withPerson(context, reconcileName, current => {
      const { agentId, action, ...body } = reconcileSchema.parse(input)
      return reconcile(current, agentId, { ...body, action: action === 'use_draft' ? 'publish_draft' : action },
        { entryPoint: 'reconcile' })
    }),
  },
]
