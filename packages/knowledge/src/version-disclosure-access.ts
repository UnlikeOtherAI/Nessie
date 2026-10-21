import {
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
 */
export const canReadKnowledgePageVersion = (
  version: Pick<KnowledgePageVersionRecord, 'basisScopes' | 'disclosureSources'>,
  viewer: DisclosureViewer,
): boolean =>
  viewerSatisfiesBasis([
    ...version.basisScopes,
    ...version.disclosureSources.map((source) => ({ scopeType: 'channel', scopeId: source.sourceChannelId })),
  ], viewer)
