import type { Prisma } from '@prisma/client'
import {
  AgentListingCountsSchema,
  AgentStoreCategorySchema,
  type AgentListingAppNeed,
  type AgentListingChecks,
  type AgentListingCounts,
  type AgentListingDetail,
  type AgentListingInstallRecord,
  type AgentListingManage,
  type AgentListingSummary,
  type AgentListingVersionRecord,
} from '@nessie/schemas'

import type { AgentSnapshotConfig } from '../snapshot-config.js'

/**
 * The only place a store record is built (docs/plans/2026-10-05-agent-store/
 * 03-architecture.md → "Listing, searching, counting").
 *
 * A listing is read by people outside its publisher's team and, when it is
 * public, outside its organisation, so the columns a record may come from are
 * an allow-list: `LISTING_RECORD_SELECT` is everything this module ever reads,
 * and nothing it reads that is not on the wire — the picture's attachment id,
 * the publishing organisation's name — leaves except as the rule below allows.
 * It cannot emit the source agent, the person who created the listing, the
 * organisation's id, an original text, a source reference, the ticks or a
 * finding's reason: none of them is selected.
 */

/** A store listing at most needs these, and a record is never built from anything else. */
export const LISTING_RECORD_SELECT = {
  audience: true,
  avatarAttachmentId: true,
  avatarBackgroundColor: true,
  category: true,
  description: true,
  id: true,
  installCount: true,
  name: true,
  organization: { select: { name: true, externalOrgId: true } },
  publishedVersion: { select: { counts: true, number: true, publishedAt: true } },
  role: true,
  showPublisher: true,
  slug: true,
  status: true,
  summary: true,
} satisfies Prisma.AgentListingSelect

export type ListingRecordRow = Prisma.AgentListingGetPayload<{ select: typeof LISTING_RECORD_SELECT }>

/** A public listing's install count is shown from three: one or two teams is somebody's test, not a signal. */
const INSTALL_COUNT_FLOOR = 3

export const EMPTY_LISTING_COUNTS: AgentListingCounts = {
  checklists: 0,
  documents: 0,
  examples: 0,
  lessons: 0,
  procedures: 0,
  schedules: 0,
}

/** A version's stored counts. Throws on a column it cannot read: a count is said out loud, never guessed. */
export const parseListingCounts = (value: unknown): AgentListingCounts => AgentListingCountsSchema.parse(value)

/** The listing's picture, served under the listing's own visibility. */
export const listingAvatarPath = (slug: string): string =>
  `/api/agent-store/listings/${encodeURIComponent(slug)}/avatar`

export const presentListingSummary = (
  row: ListingRecordRow,
  input: { installedHere: boolean; publisherName: string | null },
): AgentListingSummary => {
  const published = row.publishedVersion
  const reachesEveryone = row.audience === 'global'
  return {
    audience: row.audience,
    avatarBackgroundColor: row.avatarBackgroundColor,
    avatarUrl: row.avatarAttachmentId ? listingAvatarPath(row.slug) : null,
    category: AgentStoreCategorySchema.parse(row.category),
    counts: published ? parseListingCounts(published.counts) : EMPTY_LISTING_COUNTS,
    id: row.id,
    installCount: reachesEveryone && row.installCount >= INSTALL_COUNT_FLOOR ? row.installCount : null,
    installedHere: input.installedHere,
    name: row.name,
    // The organisation is named only when its publisher chose to be, and only
    // where strangers read it; inside an organisation everyone knows who it is.
    publisherName: row.showPublisher && reachesEveryone ? input.publisherName : null,
    publishedAt: published?.publishedAt ? published.publishedAt.toISOString() : null,
    role: row.role,
    slug: row.slug,
    status: row.status,
    summary: row.summary,
    version: published?.number ?? null,
  }
}

export type ListingDetailParts = {
  apps: AgentListingAppNeed[]
  checks: AgentListingChecks
  config: AgentSnapshotConfig | null
  installedHere: boolean
  publisherName: string | null
  installs: AgentListingInstallRecord[]
  manage: AgentListingManage | null
  versions: AgentListingVersionRecord[]
  viewer: AgentListingDetail['viewer']
}

/** A submission's picture, for a reviewer: the version's own copy, before any listing carries it. */
export const submissionAvatarPath = (versionId: string): string =>
  `/api/agent-store/review/${encodeURIComponent(versionId)}/avatar`

/**
 * A submitted version shown as an installer will see its listing — the
 * reviewer's preview. Built from the version, never from the source agent;
 * `installs`, `versions` and `manage` are empty, and `checks.reviewedAt` is
 * null until it is approved.
 */
export const presentSubmissionListing = (input: {
  apps: AgentListingAppNeed[]
  checks: AgentListingChecks
  config: AgentSnapshotConfig
  listing: { id: string; organizationName: string; slug: string; status: AgentListingSummary['status'] }
  version: {
    audience: NonNullable<AgentListingSummary['audience']>
    avatarAttachmentId: string | null
    category: string
    counts: unknown
    description: string
    id: string
    name: string
    number: number
    publishedAt: Date | null
    role: string
    showPublisher: boolean
    summary: string
  }
}): AgentListingDetail => ({
  audience: input.version.audience,
  avatarBackgroundColor: input.config.avatarBackgroundColor,
  avatarUrl: input.version.avatarAttachmentId ? submissionAvatarPath(input.version.id) : null,
  category: AgentStoreCategorySchema.parse(input.version.category),
  checks: input.checks,
  counts: parseListingCounts(input.version.counts),
  description: input.version.description,
  id: input.listing.id,
  installCount: null,
  installedHere: false,
  installs: [],
  manage: null,
  modelHint: input.config.model,
  name: input.version.name,
  needs: { apps: input.apps, grants: input.config.grants },
  publishedAt: input.version.publishedAt ? input.version.publishedAt.toISOString() : null,
  publisherName: input.version.showPublisher && input.version.audience === 'global'
    ? input.listing.organizationName
    : null,
  role: input.version.role,
  slug: input.listing.slug,
  status: input.listing.status,
  summary: input.version.summary,
  version: input.version.number,
  versions: [],
  viewer: { canInstall: false, installRefusal: 'not_listed' },
  worksWithTeam: input.config.worksWithTeam,
})

export const presentListingDetail = (row: ListingRecordRow, parts: ListingDetailParts): AgentListingDetail => ({
  ...presentListingSummary(row, { installedHere: parts.installedHere, publisherName: parts.publisherName }),
  checks: parts.checks,
  description: row.description,
  installs: parts.installs,
  manage: parts.manage,
  modelHint: parts.config?.model ?? null,
  needs: { apps: parts.apps, grants: parts.config?.grants ?? [] },
  versions: parts.versions,
  viewer: parts.viewer,
  worksWithTeam: parts.config?.worksWithTeam ?? false,
})
