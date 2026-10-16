import type { DisclosureViewer } from '@nessie/runtime'
import type { SpaceViewer } from './access.js'

/** Provider-neutral inputs for the knowledge directory reads. */
export type ListSpacesInput = {
  /** Internal Finder split: agent homes have their own directory. */
  agentOwnedOnly?: boolean
  cursor?: string
  direction?: 'forward' | 'backward'
  /** Internal Finder split: ordinary shared folders must not be crowded out by agent homes. */
  excludeAgentOwned?: boolean
  // Personal spaces have their own stable doorway (My Docs) and are omitted
  // from general/project navigation unless a picker explicitly asks for them.
  includePersonal?: boolean
  limit?: number
  organizationId: string
  projectId?: string
  /** Intersect readability with this space's ownership by the viewer's admitted selected team. */
  teamOwnedOnly?: boolean
  // When set (and not a bypass viewer), results are filtered to spaces the
  // viewer is allowed to read.
  viewer?: SpaceViewer
}

export type ListPagesInput = {
  disclosureViewer?: DisclosureViewer
  organizationId: string
  spaceId: string
  includeArchived?: boolean
}

export type ListPageSummariesInput = {
  organizationId: string
  disclosureViewer?: DisclosureViewer
  includeArchived?: boolean
  /** Shared subtrees/Latest require full metadata authority, as their old reader did. */
  publishedProjection?: boolean
  /** Latest already has its row facts; its second read only settles authority. */
  includeRowFacts?: boolean
} & ({ spaceId: string; pageIds?: never } | { pageIds: readonly string[]; spaceId?: never })

export type ListRecentPagesInput = {
  disclosureViewer?: DisclosureViewer
  organizationId: string
  // Required: this list is always "this project's recent documents".
  projectId: string
  // Defaults to 5, clamped to 20.
  limit?: number
  // When set (and not a bypass viewer), results are pre-filtered in SQL to
  // spaces the viewer is allowed to read (mirrors canReadSpace).
  viewer?: SpaceViewer
}
