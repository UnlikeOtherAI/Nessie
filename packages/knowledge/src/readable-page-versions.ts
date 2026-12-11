import type { DisclosureViewer } from '@nessie/runtime'
import { canReadKnowledgePageVersion } from './version-disclosure-access.js'
import type { KnowledgePageVersionRecord, KnowledgeProvider } from './types.js'

/**
 * The version half of a document read. The caller has already admitted the
 * page (its space or a share, then its whole history); each version is then
 * checked against this viewer's source boundary. The page's version list
 * (`GET /api/knowledge-base/pages/:pageId/versions`), the downloads, the
 * previews, the paired-agent document tools and the agent's `kb_page_versions`
 * all read versions through these two functions, so no surface decides on its
 * own which versions a reader may see.
 */
type VersionProvider = Pick<KnowledgeProvider, 'listVersions'>

/** Every version of an admitted page this viewer may read, newest first. */
export const readableKnowledgePageVersions = async (
  provider: VersionProvider, organizationId: string, pageId: string, viewer: DisclosureViewer | null,
): Promise<KnowledgePageVersionRecord[]> => {
  const versions = await provider.listVersions(organizationId, pageId)
  return versions.filter((version) => canReadKnowledgePageVersion(version, viewer))
}

/** One exact immutable version of an admitted page, or null when it is missing or not readable. */
export const readableKnowledgePageVersion = async (
  provider: VersionProvider, organizationId: string, pageId: string, versionId: string,
  viewer: DisclosureViewer | null,
): Promise<KnowledgePageVersionRecord | null> => {
  const versions = await provider.listVersions(organizationId, pageId, versionId)
  const version = versions.find((candidate) => candidate.id === versionId)
  return version !== undefined && canReadKnowledgePageVersion(version, viewer) ? version : null
}
