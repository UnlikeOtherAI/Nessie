import type { Prisma, PrismaClient, ToolGroupEvaluationCampaign, ToolGroupEvaluationAttempt } from '@prisma/client'
import { ToolGroupEvaluationCampaignSchema, ToolGroupEvaluationAttemptSchema, ToolGroupEvaluationCampaignSummarySchema,
  ToolGroupEvaluationCampaignParamsSchema,
  buildPage, decodeKeysetCursor, resolvePageLimit,
  type ToolGroupEvaluationLineage, type ToolGroupEvaluationSelector,
  type ToolGroupEvaluationSuite, type ToolGroupEvaluationCampaignListQuery, type RunCreditBudgetIntent } from '@nessie/schemas'
import { ToolGroupEvaluationError, type toolGroupEvaluationScope } from './tool-group-evaluation-authority.js'
import { evaluationJson } from './tool-group-evaluation-store.js'
import { captureCampaignBillingOrigin } from './tool-group-campaign-origin.js'
import type { EvaluationReceiptWrite } from './tool-group-evaluation-execution.js'

type Scope = Pick<ReturnType<typeof toolGroupEvaluationScope>, 'organizationId' | 'teamId' | 'createdByUserId'>
type Database = PrismaClient | Prisma.TransactionClient
const scopeColumns = ({ organizationId, teamId, createdByUserId }: Scope) => ({
  organizationId, teamId, createdByUserId,
})
const fundingRecord = (row: Pick<ToolGroupEvaluationCampaign,
  'fundingState' | 'fundingReceipt' | 'fundingFailureCode'>, exposureAvailable = false) => {
  const receipt = row.fundingReceipt as { policyId?: string; policyVersion?: number } | null
  const unavailable = row.fundingState === 'ready' && !exposureAvailable
  return { state: unavailable ? 'held' : row.fundingState, policyId: receipt?.policyId ?? null,
    policyVersion: receipt?.policyVersion ?? null, failureCode: unavailable ? 'EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE' : row.fundingFailureCode }
}
export const campaignRecord = (row: ToolGroupEvaluationCampaign, exposureAvailable = false) => {
  const manifest: Partial<ToolGroupEvaluationSuite> = { ...row.manifest as unknown as ToolGroupEvaluationSuite }
  delete manifest.trials
  return ToolGroupEvaluationCampaignSchema.parse({
    ...manifest, campaignId: row.id, lineage: row.lineage,
    creditBudgetIntent: row.creditBudgetIntent, funding: fundingRecord(row, exposureAvailable),
    sourceRevision: row.sourceRevision, plannedSelectors: row.plannedSelectors, createdAt: row.createdAt.toISOString(),
  })
}
export const attemptRecord = (row: ToolGroupEvaluationAttempt) => ToolGroupEvaluationAttemptSchema.parse({
  campaignId: row.campaignId, attemptId: row.id, selector: row.selector,
  state: row.state === 'started' ? 'running_or_unknown' : row.state,
  sourceRevision: row.sourceRevision, startedAt: row.startedAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
  journal: row.journal, result: row.result, failureCode: row.failureCode, meteringStatus: row.meteringStatus,
  invocationIds: row.invocationIds, usageEventIds: row.usageEventIds,
})
export const readEvaluationCampaign = async (db: Database, scope: Scope, campaignId: string) => {
  const row = await db.toolGroupEvaluationCampaign.findFirst({ where: { ...scopeColumns(scope), id: campaignId } })
  if (!row) throw new ToolGroupEvaluationError('EVALUATION_NOT_FOUND', 'This campaign is unavailable in your selected team.', 404)
  return row
}
export const readEvaluationAttempt = async (db: Database, scope: Scope, campaignId: string, trialId: string) => {
  const row = await db.toolGroupEvaluationAttempt.findFirst({ where: { ...scopeColumns(scope), campaignId, trialId } })
  if (!row) throw new ToolGroupEvaluationError('EVALUATION_NOT_FOUND', 'This attempt is unavailable in your selected team.', 404)
  return row
}
export const listEvaluationCampaigns = async (prisma: PrismaClient, scope: Scope,
  query: ToolGroupEvaluationCampaignListQuery, exposureAvailable = false) => {
  const cursor = decodeKeysetCursor(query.cursor)
  const validCursor = cursor && ToolGroupEvaluationCampaignParamsSchema.safeParse({ campaignId: cursor.id }).success
  if (query.cursor && !validCursor) {
    throw new ToolGroupEvaluationError('EVALUATION_CURSOR_INVALID', 'Choose a campaign cursor returned by the server.', 400)
  }
  const backward = query.direction === 'backward'
  const boundary: Prisma.ToolGroupEvaluationCampaignWhereInput = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const limit = resolvePageLimit(query.limit)
  const [total, rows] = await prisma.$transaction([
    prisma.toolGroupEvaluationCampaign.count({ where: scopeColumns(scope) }),
    prisma.toolGroupEvaluationCampaign.findMany({ where: { AND: [scopeColumns(scope), boundary] },
      orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }], take: limit + 1,
      select: { id: true, suiteId: true, bankHash: true, lineage: true, sourceRevision: true,
        createdAt: true, plannedSelectors: true, fundingState: true, fundingReceipt: true,
        fundingFailureCode: true } }),
  ], { isolationLevel: 'RepeatableRead' })
  const page = buildPage({ rows, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
  return { data: page.data.map(row => ToolGroupEvaluationCampaignSummarySchema.parse({
    campaignId: row.id, suiteId: row.suiteId, bankHash: row.bankHash, lineage: row.lineage,
    sourceRevision: row.sourceRevision, createdAt: row.createdAt.toISOString(),
    plannedTrialCount: Array.isArray(row.plannedSelectors) ? row.plannedSelectors.length : 0,
    funding: fundingRecord(row, exposureAvailable),
  })), meta: page.meta }
}
const validateLineage = async (db: Database, scope: Scope, lineage: ToolGroupEvaluationLineage) => {
  const history = scopeColumns(scope)
  if (lineage.kind === 'initial') {
    if (await db.toolGroupEvaluationTrial.findFirst({ where: history })
      || await db.toolGroupEvaluationCampaign.findFirst({ where: history })) {
      throw new ToolGroupEvaluationError('EVALUATION_LINEAGE_REQUIRED', 'Choose the existing experiment as lineage.', 409)
    }
  } else if (lineage.kind === 'legacy-bank') {
    const parent = await db.toolGroupEvaluationTrial.findFirst({ where: {
      ...scopeColumns(scope), bankHash: lineage.bankHash,
    } })
    if (!parent) {
      throw new ToolGroupEvaluationError('EVALUATION_NOT_FOUND', 'This lineage is unavailable in your selected team.', 404)
    }
  } else await readEvaluationCampaign(db, scope, lineage.campaignId)
}
export const createEvaluationCampaign = (prisma: PrismaClient,
  scope: ReturnType<typeof toolGroupEvaluationScope>, input: {
  manifest: ToolGroupEvaluationSuite; lineage: ToolGroupEvaluationLineage
  plannedSelectors: ToolGroupEvaluationSelector[]; sourceRevision: string | null
  creditBudgetIntent: RunCreditBudgetIntent
}) => prisma.$transaction(async tx => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`evaluation-lineage:${scope.organizationId}:${scope.teamId}`}, 0))`
  await validateLineage(tx, scope, input.lineage)
  const campaign = await tx.toolGroupEvaluationCampaign.create({ data: { ...scopeColumns(scope),
    suiteId: input.manifest.suiteId, bankHash: input.manifest.bankHash,
    manifest: evaluationJson(input.manifest), lineage: evaluationJson(input.lineage),
    plannedSelectors: evaluationJson(input.plannedSelectors), sourceRevision: input.sourceRevision,
    creditBudgetIntent: evaluationJson(input.creditBudgetIntent),
  } })
  await captureCampaignBillingOrigin(tx, campaign, scope)
  return campaign
})
/** Unique campaign/trial claim is permanent: no lease, timeout reclaim, mutation or redispatch. */
export const claimEvaluationAttempt = async (prisma: PrismaClient, scope: Scope,
  campaign: ToolGroupEvaluationCampaign, selector: ToolGroupEvaluationSelector, sourceRevision: string | null) => {
  const inserted = await prisma.toolGroupEvaluationAttempt.createMany({ data: [{ ...scopeColumns(scope),
    campaignId: campaign.id, trialId: selector.trialId, selector: evaluationJson(selector), sourceRevision,
  }], skipDuplicates: true })
  return { claimed: inserted.count === 1,
    row: await readEvaluationAttempt(prisma, scope, campaign.id, selector.trialId) }
}
export const writeEvaluationAttempt = async (prisma: PrismaClient, row: ToolGroupEvaluationAttempt,
  data: EvaluationReceiptWrite) => {
  const updated = await prisma.toolGroupEvaluationAttempt.updateMany({ where: {
    id: row.id, campaignId: row.campaignId, organizationId: row.organizationId, teamId: row.teamId,
    createdByUserId: row.createdByUserId, state: 'started',
  }, data })
  if (updated.count !== 1) throw new ToolGroupEvaluationError('EVALUATION_CLAIM_LOST', 'The attempt claim cannot be updated.', 409)
}
