import type { DisclosureViewer } from '@nessie/runtime'
import { canReadKnowledgePageVersion } from './version-disclosure-access.js'
import { canReadPageMetadata } from './page-metadata-disclosure.js'
import { publishedPageProjection } from './published-page-projection.js'
import type { KnowledgePageRecord, KnowledgePageVersionRecord, KnowledgeProvider } from './types.js'

type VersionDisclosure = Pick<KnowledgePageVersionRecord, 'basisScopes' | 'disclosureSources'>

/** Queries loading versions already use the same exact projection decision. */
export const readableKnowledgePageFromVersions = <T extends KnowledgePageRecord>(
  page: T, versions: readonly VersionDisclosure[], viewer: DisclosureViewer | null,
  publishedOnly = false,
): T | null => {
  if (viewer?.kind === 'denied' || !canReadPageMetadata(page, viewer)) return null
  if (publishedOnly && page.kind !== 'folder') {
    if (!page.publishedVersion || (viewer && !canReadKnowledgePageVersion(page.publishedVersion, viewer))) return null
    return publishedPageProjection(page, true)
  }
  if (versions.every(version => viewer === null || canReadKnowledgePageVersion(version, viewer))) return page
  if (!viewer || !page.publishedVersion || !canReadKnowledgePageVersion(page.publishedVersion, viewer)) return null
  return publishedPageProjection(page)
}

/** Unversioned metadata and mutation require every retained source. */
export const allKnowledgePageVersionsReadable = async (
  provider: KnowledgeProvider, page: KnowledgePageRecord, viewer: DisclosureViewer | null,
): Promise<boolean> => {
  if (viewer?.kind === 'denied' || !canReadPageMetadata(page, viewer)) return false
  const versions = await provider.listVersions(page.organizationId, page.id)
  return versions.every(version => viewer === null || canReadKnowledgePageVersion(version, viewer))
}

/** Reading an authorized published version never admits hidden draft metadata. */
export const readableKnowledgePage = async <T extends KnowledgePageRecord>(
  provider: KnowledgeProvider, page: T, viewer: DisclosureViewer | null,
  publishedOnly = false,
): Promise<T | null> => {
  if (!canReadPageMetadata(page, viewer)) return null
  const versions = await provider.listVersions(page.organizationId, page.id)
  const ordinary = readableKnowledgePageFromVersions(page, versions, viewer, publishedOnly)
  if (viewer && provider.releasedPublishedPage && (publishedOnly || !ordinary)) {
    const released = await provider.releasedPublishedPage(page, viewer)
    if (released) return released
  }
  return ordinary
}
