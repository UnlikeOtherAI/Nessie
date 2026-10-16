import type { Prisma, PrismaClient } from '@prisma/client'
import {
  AgentStoreReviewDecisionSchema,
  type AgentStoreReviewListResponse,
  type AgentStoreReviewStatus,
  type AgentStoreSubmissionDetail,
  type AgentStoreSubmissionItemDetail,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { isAgentStoreReviewer, type AgentStoreDeps } from '../authority.js'
import { ITEM_SUMMARY_SELECT, loadItemLengths, presentItemSummary } from '../catalogue/items.js'
import { presentSubmissionListing, submissionAvatarPath } from '../catalogue/presenter.js'
import { AgentStoreError } from '../errors.js'
import {
  listDomainBackendOrganizationPeopleWithNames,
  resolveDomainBackendOrganizationName,
} from '../../notification-recipients.js'
import {
  FINDING_DECISION_SELECT,
  FINDING_ITEM_SELECT,
  keptFindingsOf,
  wireFindingDetailsOf,
  wireFindingsOf,
} from '../publish/findings.js'
import { AgentSnapshotConfigSchema } from '../snapshot-config.js'

/**
 * The super-admins' queue (docs/plans/2026-10-05-agent-store/
 * 02-preparation-and-checks.md → "The super-admin review"). Bounded rather
 * than paged: everything waiting, oldest first, or the most recent decisions,
 * with `total` so the screen can say when there is more. Nothing here selects
 * an original text — it was deleted when the version was submitted — and the
 * publishing organisation and person are resolved when read, never stored.
 */

export const REVIEW_WAITING_LIMIT = 100
export const REVIEW_DECIDED_LIMIT = 50

const reviewerRequired = (): AgentStoreError =>
  new AgentStoreError('AGENT_STORE_REVIEWER_REQUIRED', 'Only Nessie staff can review the Agent Store.')

/** Every read here re-reads `User.superAdmin`; the route's guard is not the only one. */
const assertReviewer = async (prisma: PrismaClient, actor: AuthorizedActionContext): Promise<void> => {
  if (!(await isAgentStoreReviewer(prisma, actor))) throw reviewerRequired()
}

/** A version somebody sent for review: waiting, or decided since. Another version reads as missing. */
const submittedWhere = (versionId?: string): Prisma.AgentListingVersionWhereInput => ({
  ...(versionId ? { id: versionId } : {}),
  submittedAt: { not: null },
  submittedByUserId: { not: null },
})

const SUBMISSION_SELECT = {
  audience: true,
  avatarAttachmentId: true,
  category: true,
  config: true,
  counts: true,
  description: true,
  id: true,
  listing: { select: { id: true, organization: { select: { id: true } }, slug: true, status: true } },
  name: true,
  number: true,
  publishedAt: true,
  reviewDecision: true,
  reviewedAt: true,
  role: true,
  showPublisher: true,
  status: true,
  submittedAt: true,
  submittedByUserId: true,
  summary: true,
} satisfies Prisma.AgentListingVersionSelect

type SubmissionRow = Prisma.AgentListingVersionGetPayload<{ select: typeof SUBMISSION_SELECT }>

/** Every row here was submitted (`submittedWhere`), so it carries the date. */
const submittedAtOf = (row: { submittedAt: Date | null }): string => {
  if (!row.submittedAt) throw new Error('A submission carries the date it was sent')
  return row.submittedAt.toISOString()
}

/** Who sent each, by their current identity: bound names come from UOA's backend roster. */
const senderNames = async (
  prisma: PrismaClient,
  rows: readonly SubmissionRow[],
): Promise<Map<string, string | null>> => {
  const byOrganization = new Map<string, Set<string>>()
  for (const row of rows) {
    if (!row.submittedByUserId) continue
    const ids = byOrganization.get(row.listing.organization.id) ?? new Set<string>()
    ids.add(row.submittedByUserId)
    byOrganization.set(row.listing.organization.id, ids)
  }
  const names = new Map<string, string | null>()
  await Promise.all([...byOrganization].map(async ([organizationId, userIds]) => {
    const people = await listDomainBackendOrganizationPeopleWithNames(prisma, {
      organizationId, userIds: [...userIds],
    })
    for (const person of people) names.set(`${organizationId}:${person.userId}`, person.displayName)
  }))
  return names
}

const senderOf = (names: ReadonlyMap<string, string | null>, row: SubmissionRow): string | null =>
  (row.submittedByUserId
    ? names.get(`${row.listing.organization.id}:${row.submittedByUserId}`) : undefined) ?? null

const organizationNames = async (
  prisma: PrismaClient,
  rows: readonly SubmissionRow[],
): Promise<Map<string, string | null>> => {
  const ids = [...new Set(rows.map((row) => row.listing.organization.id))]
  const names = await Promise.all(ids.map(async (organizationId) => [
    organizationId,
    await resolveDomainBackendOrganizationName(prisma, { organizationId }),
  ] as const))
  return new Map(names)
}

const keptCountOf = async (prisma: PrismaClient, row: SubmissionRow): Promise<number> => {
  const [items, decisions] = await Promise.all([
    prisma.agentListingItem.findMany({ select: FINDING_ITEM_SELECT, where: { versionId: row.id } }),
    prisma.agentListingFindingDecision.findMany({ select: FINDING_DECISION_SELECT, where: { versionId: row.id } }),
  ])
  return keptFindingsOf(items, decisions, row.audience).length
}

/** `GET /api/agent-store/review?status=waiting|decided`. */
export const listSubmissions = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  status: AgentStoreReviewStatus,
): Promise<AgentStoreReviewListResponse> => {
  await assertReviewer(prisma, actor)
  const waitingWhere: Prisma.AgentListingVersionWhereInput = { AND: [submittedWhere(), { status: 'in_review' }] }
  // A version sent back and sent again is waiting, not decided, until a reviewer answers it again.
  const decidedWhere: Prisma.AgentListingVersionWhereInput = {
    AND: [submittedWhere(), { reviewDecision: { not: null } }, { status: { not: 'in_review' } }],
  }
  const where = status === 'waiting' ? waitingWhere : decidedWhere
  const [rows, waiting, total] = await Promise.all([
    prisma.agentListingVersion.findMany({
      orderBy: status === 'waiting' ? [{ submittedAt: 'asc' }, { id: 'asc' }] : [{ reviewedAt: 'desc' }, { id: 'asc' }],
      select: SUBMISSION_SELECT,
      take: status === 'waiting' ? REVIEW_WAITING_LIMIT : REVIEW_DECIDED_LIMIT,
      where,
    }),
    prisma.agentListingVersion.count({ where: waitingWhere }),
    prisma.agentListingVersion.count({ where }),
  ])
  const [names, orgNames] = await Promise.all([
    senderNames(prisma, rows), organizationNames(prisma, rows),
  ])
  const submissions = await Promise.all(rows.map(async (row) => {
    const config = AgentSnapshotConfigSchema.parse(row.config)
    const decision = AgentStoreReviewDecisionSchema.safeParse(row.reviewDecision)
    return {
      avatarBackgroundColor: config.avatarBackgroundColor,
      avatarUrl: row.avatarAttachmentId ? submissionAvatarPath(row.id) : null,
      decidedAt: row.status === 'in_review' || !row.reviewedAt ? null : row.reviewedAt.toISOString(),
      decision: row.status === 'in_review' || !decision.success ? null : decision.data,
      keptFindings: await keptCountOf(prisma, row),
      name: row.name,
      number: row.number,
      organizationName: orgNames.get(row.listing.organization.id) ?? null,
      publisherName: senderOf(names, row),
      role: row.role,
      submittedAt: submittedAtOf(row),
      versionId: row.id,
    }
  }))
  return { submissions, total, waiting }
}

const findSubmission = async (prisma: PrismaClient, versionId: string): Promise<SubmissionRow> => {
  const row = await prisma.agentListingVersion.findFirst({
    select: SUBMISSION_SELECT, where: submittedWhere(versionId),
  })
  if (!row) throw new AgentStoreError('AGENT_STORE_VERSION_NOT_FOUND', 'Version not found')
  return row
}

/** `GET /api/agent-store/review/:versionId` — the listing as it will be seen, with who sent it. */
export const getSubmission = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  versionId: string,
): Promise<AgentStoreSubmissionDetail> => {
  await assertReviewer(prisma, actor)
  const row = await findSubmission(prisma, versionId)
  const [items, decisions] = await Promise.all([
    prisma.agentListingItem.findMany({
      orderBy: { position: 'asc' },
      select: { ...ITEM_SUMMARY_SELECT, ...FINDING_ITEM_SELECT },
      where: { included: true, versionId: row.id },
    }),
    prisma.agentListingFindingDecision.findMany({ select: FINDING_DECISION_SELECT, where: { versionId: row.id } }),
  ])
  const config = AgentSnapshotConfigSchema.parse(row.config)
  const [lengths, apps, names, orgNames] = await Promise.all([
    loadItemLengths(prisma, items.map((item) => item.id)),
    deps.resolveAppNeeds(actor, config.apps),
    senderNames(prisma, [row]),
    organizationNames(prisma, [row]),
  ])
  const viewer = { audience: row.audience, viewerUserId: null }
  return {
    items: items.map((item) => ({
      ...presentItemSummary(item, lengths.get(item.id) ?? 0),
      findings: wireFindingsOf(item, decisions, viewer),
    })),
    listing: presentSubmissionListing({
      apps,
      checks: {
        checkedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
        kept: keptFindingsOf(items.filter((item) => item.kind !== 'listing'), decisions, row.audience)
          .map(({ finding, item }) => ({ detector: finding.detector, itemId: item.id, itemTitle: item.title })),
        reviewedAt: row.reviewDecision === 'approve' && row.reviewedAt ? row.reviewedAt.toISOString() : null,
      },
      config,
      listing: {
        id: row.listing.id,
        organizationName: orgNames.get(row.listing.organization.id) ?? null,
        slug: row.listing.slug,
        status: row.listing.status,
      },
      version: row,
    }),
    number: row.number,
    organizationName: orgNames.get(row.listing.organization.id) ?? null,
    publisherName: senderOf(names, row),
    status: row.status,
    submittedAt: submittedAtOf(row),
    versionId: row.id,
  }
}

/**
 * `GET /api/agent-store/review/:versionId/items/:itemId` — the prepared text
 * and every finding with its reason; never the original.
 */
export const readSubmissionItem = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  versionId: string,
  itemId: string,
): Promise<AgentStoreSubmissionItemDetail> => {
  await assertReviewer(prisma, actor)
  const row = await findSubmission(prisma, versionId)
  const [item, decisions] = await Promise.all([
    prisma.agentListingItem.findFirst({
      select: { ...FINDING_ITEM_SELECT, preparedText: true },
      where: { id: itemId, included: true, versionId: row.id },
    }),
    prisma.agentListingFindingDecision.findMany({
      select: FINDING_DECISION_SELECT, where: { itemId, versionId: row.id },
    }),
  ])
  if (!item) throw new AgentStoreError('AGENT_STORE_ITEM_NOT_FOUND', 'Item not found')
  return {
    findings: wireFindingDetailsOf(item, decisions, { audience: row.audience, viewerUserId: null }),
    id: item.id,
    text: item.preparedText,
  }
}

/** A submission's picture, for the review route to stream: the version's own copy. */
export const resolveSubmissionAvatar = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  versionId: string,
): Promise<{ attachmentId: string; organizationId: string } | null> => {
  await assertReviewer(prisma, actor)
  const row = await prisma.agentListingVersion.findFirst({
    select: { avatarAttachment: { select: { id: true, organizationId: true } } },
    where: submittedWhere(versionId),
  })
  if (!row) throw new AgentStoreError('AGENT_STORE_VERSION_NOT_FOUND', 'Version not found')
  const picture = row.avatarAttachment
  return picture ? { attachmentId: picture.id, organizationId: picture.organizationId } : null
}
