import { Prisma, type PrismaClient } from '@prisma/client'
import type { AgentListingCounts, AuthorizedActionContext } from '@nessie/schemas'

import {
  resolveListingManageAuthority,
  type AgentListingManageAuthority,
  type AgentStoreAuthorityDeps,
} from '../authority.js'
import { LISTING_FACTS_SELECT, type ListingFacts } from '../catalogue/reader.js'
import { AgentStoreError } from '../errors.js'
import { agentListingManageCandidatesWhere, agentStoreViewerOf } from '../visibility.js'

/** What a version holds, by true count, over its included items. */
export const countsOfItems = (
  items: ReadonlyArray<{ included: boolean; kind: string; memoryKind?: string | null }>,
): AgentListingCounts => {
  const counts: AgentListingCounts = {
    checklists: 0, documents: 0, examples: 0, lessons: 0, procedures: 0, schedules: 0,
  }
  for (const item of items) {
    if (!item.included) continue
    if (item.kind === 'document') counts.documents += 1
    else if (item.kind === 'checklist') counts.checklists += 1
    else if (item.kind === 'schedule') counts.schedules += 1
    else if (item.kind === 'memory') {
      if (item.memoryKind === 'procedure') counts.procedures += 1
      else if (item.memoryKind === 'experience') counts.lessons += 1
      else counts.examples += 1
    }
  }
  return counts
}

/**
 * A second open version of one listing loses on the database, not on a
 * read-then-write race: the partial unique index reports `listing_id`, the
 * listing's one-per-agent index `source_agent_id`, and a number taken twice
 * `(listing_id, number)`. Each is somebody else's draft arriving first.
 */
export const versionOpenRace = (error: unknown): AgentStoreError | null => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return null
  const target = JSON.stringify(error.meta?.['target'] ?? null)
  return /listing_id|source_agent_id|sourceAgentId|listingId/.test(target)
    ? new AgentStoreError('AGENT_STORE_VERSION_OPEN', 'This agent already has a version in progress.')
    : null
}

export const versionNotFound = (): AgentStoreError =>
  new AgentStoreError('AGENT_STORE_VERSION_NOT_FOUND', 'Version not found')

export const versionNotEditable = (details?: Record<string, unknown>): AgentStoreError =>
  new AgentStoreError('AGENT_STORE_VERSION_NOT_EDITABLE', 'This version can no longer be changed.', details)

export const MANAGED_VERSION_SELECT = {
  audience: true,
  avatarAttachmentId: true,
  category: true,
  changeNote: true,
  description: true,
  failure: true,
  id: true,
  listing: { select: LISTING_FACTS_SELECT },
  name: true,
  number: true,
  reviewNote: true,
  role: true,
  showPublisher: true,
  status: true,
  submittedAt: true,
  summary: true,
  updatedAt: true,
} satisfies Prisma.AgentListingVersionSelect

export type ManagedVersionRow = Prisma.AgentListingVersionGetPayload<{ select: typeof MANAGED_VERSION_SELECT }>

export type ManagedVersion = {
  authority: AgentListingManageAuthority
  listing: ListingFacts
  version: ManagedVersionRow
}

/**
 * A version its reader manages, or a missing one. A version is its listing's
 * team content: it is looked for only among the listings of the selected team,
 * and anybody who does not manage the listing reads it as absent — never a
 * 403 that confirms it exists.
 */
export const loadManagedVersion = async (
  prisma: PrismaClient,
  deps: AgentStoreAuthorityDeps,
  actor: AuthorizedActionContext,
  versionId: string,
): Promise<ManagedVersion> => {
  const version = await prisma.agentListingVersion.findFirst({
    select: MANAGED_VERSION_SELECT,
    where: { id: versionId, listing: { is: agentListingManageCandidatesWhere(agentStoreViewerOf(actor)) } },
  })
  if (!version) throw versionNotFound()
  const authority = await resolveListingManageAuthority(prisma, deps, actor, version.listing)
  if (!authority.manages) throw versionNotFound()
  return { authority, listing: version.listing, version }
}
