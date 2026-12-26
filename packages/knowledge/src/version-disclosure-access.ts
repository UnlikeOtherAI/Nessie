import {
  hashJsonValue,
  viewerSatisfiesBasis,
  type DisclosureViewer,
} from '@nessie/runtime'
import type { KnowledgePageVersionRecord } from './types.js'

/**
 * The version-level half of document access. Callers must first establish the
 * ordinary space/home entitlement; a source-derived version then requires every
 * narrower basis scope and every explicitly referenced private source room.
 * Original authors govern release, not reading inside an already held source
 * audience. Unknown authors never make a missing source room readable.
 *
 * A viewer assembled without a disclosure viewer has no source boundary to be
 * held to, so it reads every version of a page it was already admitted to.
 */
export const canReadKnowledgePageVersion = (
  version: Pick<KnowledgePageVersionRecord, 'basisScopes' | 'disclosureSources'>,
  viewer: DisclosureViewer | null,
): boolean => viewer === null || viewerSatisfiesBasis([
  ...version.basisScopes,
  ...version.disclosureSources.map((source) => ({ scopeType: 'channel', scopeId: source.sourceChannelId })),
], viewer)

/**
 * Whether a body a run read earlier is still that version's body. An active
 * draft is edited in place, so a later save of the same draft leaves its row
 * with new text and a higher draftRevision. That is an edit, the same as a new
 * version beside the old one, and it takes nothing back from its readers. Text
 * that changed without a new revision, or a read that recorded no revision,
 * does not hold. Callers check access to the current row separately.
 */
export const knowledgeVersionBodyHolds = (
  version: { body: string | null; sourceContentHash: string | null; draftRevision: number | null },
  read: { hash: string; draftRevision?: number },
): boolean => (version.sourceContentHash ?? hashJsonValue(version.body)) === read.hash
  || read.draftRevision !== undefined && (version.draftRevision ?? 0) > read.draftRevision
