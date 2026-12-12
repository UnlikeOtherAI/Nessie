import type { PrismaClient } from '@prisma/client'
import { AGENT_PORTRAIT_OWNER_KIND } from '@nessie/db'
import type {
  AgentListingChecks,
  AgentListingDetail,
  AgentListingItemText,
  AgentListingItemsResponse,
  AgentStoreAudience,
  AuthorizedActionContext,
} from '@nessie/schemas'

import {
  isAgentStoreReviewer,
  mayCreateAgentsInSelectedTeam,
  type AgentStoreAuthorityDeps,
  type AgentStoreDeps,
} from '../authority.js'
import { resolveAgentAvatarStyleSafely } from '../../agent-avatar-style.js'
import { AgentStoreError } from '../errors.js'
import { FINDING_ITEM_SELECT, keptFindingsOf, loadVersionFindingDecisions } from '../publish/findings.js'
import { AgentSnapshotConfigSchema } from '../snapshot-config.js'
import { agentStoreViewerOf } from '../visibility.js'
import { ITEM_SUMMARY_SELECT, loadItemLengths, presentItemSummary } from './items.js'
import { buildListingManage } from './manage.js'
import { LISTING_RECORD_SELECT, presentListingDetail } from './presenter.js'
import {
  findReadableListing,
  findVisibleListing,
  listingNotFound,
  listingsInstalledInTeam,
  teamInstallsOfListing,
} from './reader.js'

/**
 * A listing as a reader opens it (docs/plans/2026-10-05-agent-store/
 * 03-architecture.md → "Routes"). Every read starts from the one visibility
 * rule — the page and its picture also admit the listing's managers — and a
 * listing the reader may not read answers as a missing one.
 */

const PUBLISHED_VERSION_SELECT = {
  audience: true,
  config: true,
  id: true,
  publishedAt: true,
  reviewDecision: true,
  reviewedAt: true,
  submittedAt: true,
} as const

const itemNotFound = (): AgentStoreError => new AgentStoreError('AGENT_STORE_ITEM_NOT_FOUND', 'Item not found')

/**
 * What the Checks tab states: when the published version passed its checks
 * (published at once, or submitted for review), when a super-admin approved
 * it, and the findings its publisher kept — never the model's reason. The
 * listing's own words are on the page itself, so only items a reader can open
 * are named.
 */
const checksOf = async (
  prisma: PrismaClient,
  published: { audience: AgentStoreAudience; id: string; publishedAt: Date | null; reviewDecision: string | null;
    reviewedAt: Date | null; submittedAt: Date | null } | null,
): Promise<AgentListingChecks> => {
  if (!published) return { checkedAt: null, kept: [], reviewedAt: null }
  const [items, decisions] = await Promise.all([
    prisma.agentListingItem.findMany({ select: FINDING_ITEM_SELECT, where: { versionId: published.id } }),
    loadVersionFindingDecisions(prisma, published.id),
  ])
  const checkedAt = published.submittedAt ?? published.publishedAt
  return {
    checkedAt: checkedAt ? checkedAt.toISOString() : null,
    kept: keptFindingsOf(items.filter((item) => item.kind !== 'listing'), decisions, published.audience)
      .map(({ finding, item }) => ({ detector: finding.detector, itemId: item.id, itemTitle: item.title })),
    reviewedAt: published.reviewDecision === 'approve' && published.reviewedAt
      ? published.reviewedAt.toISOString()
      : null,
  }
}

/** `GET /api/agent-store/listings/:slug` — sees it, or manages it. */
export const getAgentListing = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  slug: string,
): Promise<AgentListingDetail> => {
  const readable = await findReadableListing(prisma, deps, actor, slug)
  if (!readable) throw listingNotFound()
  const { authority, facts, visible } = readable
  const viewer = agentStoreViewerOf(actor)
  const [row, published, history, installed, installs, reviewer] = await Promise.all([
    prisma.agentListing.findUniqueOrThrow({ select: LISTING_RECORD_SELECT, where: { id: facts.id } }),
    facts.publishedVersionId
      ? prisma.agentListingVersion.findUnique({
        select: PUBLISHED_VERSION_SELECT, where: { id: facts.publishedVersionId },
      })
      : null,
    prisma.agentListingVersion.findMany({
      orderBy: { number: 'desc' },
      select: { changeNote: true, id: true, number: true, publishedAt: true },
      where: { listingId: facts.id, publishedAt: { not: null }, status: { in: ['published', 'superseded'] } },
    }),
    listingsInstalledInTeam(prisma, viewer.teamId, [facts.id]),
    teamInstallsOfListing(prisma, actor, facts.id),
    facts.status === 'listed' && facts.audience === 'global' ? isAgentStoreReviewer(prisma, actor) : false,
  ])
  const config = published ? AgentSnapshotConfigSchema.parse(published.config) : null
  const [apps, checks, manage] = await Promise.all([
    config ? deps.resolveAppNeeds(actor, config.apps) : [],
    checksOf(prisma, published),
    buildListingManage(prisma, { authority, facts, reviewer }),
  ])
  const listed = facts.status === 'listed' && visible
  const canCreate = mayCreateAgentsInSelectedTeam(actor)
  return presentListingDetail(row, {
    apps,
    checks,
    config,
    installedHere: installed.has(facts.id),
    installs,
    manage,
    versions: history.flatMap((version) => (version.publishedAt
      ? [{
        changeNote: version.changeNote,
        current: version.id === facts.publishedVersionId,
        number: version.number,
        publishedAt: version.publishedAt.toISOString(),
      }]
      : [])),
    viewer: {
      canInstall: listed && canCreate,
      installRefusal: !listed ? 'not_listed' : canCreate ? null : 'cannot_create_agents',
    },
  })
}

/**
 * `GET /api/agent-store/listings/:slug/items` — the published version's index;
 * the listing's own words are not among it.
 */
export const listListingItems = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  slug: string,
): Promise<AgentListingItemsResponse> => {
  const listing = await findVisibleListing(prisma, actor, slug)
  if (!listing) throw listingNotFound()
  if (!listing.publishedVersionId) return { items: [] }
  const rows = await prisma.agentListingItem.findMany({
    orderBy: { position: 'asc' },
    select: ITEM_SUMMARY_SELECT,
    where: { included: true, kind: { not: 'listing' }, versionId: listing.publishedVersionId },
  })
  const lengths = await loadItemLengths(prisma, rows.map((row) => row.id))
  return { items: rows.map((row) => presentItemSummary(row, lengths.get(row.id) ?? 0)) }
}

/** `GET /api/agent-store/listings/:slug/items/:itemId` — the text exactly as the agent will be given it. */
export const readListingItemText = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  slug: string,
  itemId: string,
): Promise<AgentListingItemText> => {
  const listing = await findVisibleListing(prisma, actor, slug)
  if (!listing) throw listingNotFound()
  if (!listing.publishedVersionId) throw itemNotFound()
  const item = await prisma.agentListingItem.findFirst({
    select: { id: true, preparedText: true },
    where: { id: itemId, included: true, kind: { not: 'listing' }, versionId: listing.publishedVersionId },
  })
  if (!item) throw itemNotFound()
  return { id: item.id, text: item.preparedText }
}

/**
 * The listing's picture, for the avatar route to stream, read through the
 * listing's own visibility: its stock portrait in the viewer's team style —
 * the picture an install there receives — or else the listing-owned copy of
 * the publisher's own. Both are stored under the publishing organisation.
 * Null when there is none.
 */
export const resolveListingAvatar = async (
  prisma: PrismaClient,
  deps: AgentStoreAuthorityDeps,
  actor: AuthorizedActionContext,
  slug: string,
): Promise<{ attachmentId: string; organizationId: string } | null> => {
  const readable = await findReadableListing(prisma, deps, actor, slug)
  if (!readable) throw listingNotFound()
  const style = await resolveAgentAvatarStyleSafely(prisma, {
    organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId ?? null,
  })
  const [listing, stock] = await Promise.all([
    prisma.agentListing.findUnique({
      select: { avatarAttachment: { select: { id: true, organizationId: true } } },
      where: { id: readable.facts.id },
    }),
    style.preset === 'custom'
      ? null
      : prisma.agentPortrait.findUnique({
        select: { attachment: { select: { id: true, organizationId: true } } },
        where: {
          ownerKind_ownerId_memberKey_style: {
            ownerKind: AGENT_PORTRAIT_OWNER_KIND.LISTING,
            ownerId: readable.facts.id,
            memberKey: '',
            style: style.preset,
          },
        },
      }),
  ])
  const attachment = stock?.attachment ?? listing?.avatarAttachment ?? null
  return attachment ? { attachmentId: attachment.id, organizationId: attachment.organizationId } : null
}
