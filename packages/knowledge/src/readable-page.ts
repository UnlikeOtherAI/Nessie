import type { DisclosureViewer } from '@nessie/runtime'
import { canReadKnowledgePageVersion } from './version-disclosure-access.js'
import { publishedPageProjection } from './published-page-projection.js'
import type { KnowledgePageRecord, KnowledgePageVersionRecord, KnowledgeProvider } from './types.js'

type VersionDisclosure = Pick<KnowledgePageVersionRecord, 'basisScopes' | 'disclosureSources'>

/** Queries loading versions already use the same exact projection decision. */
export const projectReadableKnowledgePage = <T extends KnowledgePageRecord>(
  page: T, allVersionsReadable: boolean, viewer: DisclosureViewer | null,
  publishedOnly = false,
): T | null => {
  if (viewer?.kind === 'denied') return null
  if (publishedOnly && page.kind !== 'folder') {
    if (!page.publishedVersion || (viewer && !canReadKnowledgePageVersion(page.publishedVersion, viewer))) return null
    return publishedPageProjection(page, true)
  }
  const latestReadable = !viewer || !page.latestVersion || canReadKnowledgePageVersion(page.latestVersion, viewer)
  if (allVersionsReadable && latestReadable) return page
  if (!viewer || !page.publishedVersion || !canReadKnowledgePageVersion(page.publishedVersion, viewer)) return null
  return publishedPageProjection(page)
}

export const readableKnowledgePageFromVersions = <T extends KnowledgePageRecord>(
  page: T, versions: readonly VersionDisclosure[], viewer: DisclosureViewer | null,
  publishedOnly = false,
): T | null => projectReadableKnowledgePage(page, versions.every(version =>
  viewer === null || canReadKnowledgePageVersion(version, viewer)), viewer, publishedOnly)

/** Unversioned metadata and mutation require every retained source. */
export const allKnowledgePageVersionsReadable = async (
  provider: Pick<KnowledgeProvider, 'listVersions' | 'pageIdsWithUnreadableVersions'>,
  page: KnowledgePageRecord, viewer: DisclosureViewer | null,
): Promise<boolean> => {
  if (viewer === null) return true
  if (viewer.kind === 'denied') return false
  if (provider.pageIdsWithUnreadableVersions) {
    const restricted = await provider.pageIdsWithUnreadableVersions(page.organizationId, [page.id], viewer)
    return !restricted.has(page.id)
  }
  const versions = await provider.listVersions(page.organizationId, page.id)
  return versions.every(version => canReadKnowledgePageVersion(version, viewer))
}

const readableKnowledgePageWithRelease = async <T extends KnowledgePageRecord>(
  provider: KnowledgeProvider, page: T, viewer: DisclosureViewer | null, allVersionsReadable: boolean,
  publishedOnly: boolean,
): Promise<T | null> => {
  const ordinary = projectReadableKnowledgePage(page, allVersionsReadable, viewer, publishedOnly)
  if (viewer && provider.releasedPublishedPage && (publishedOnly || !ordinary)) {
    const released = await provider.releasedPublishedPage(page, viewer)
    if (released) return released
  }
  return ordinary
}

/** Reading an authorized published version never admits hidden draft metadata. */
export const readableKnowledgePage = async <T extends KnowledgePageRecord>(
  provider: KnowledgeProvider, page: T, viewer: DisclosureViewer | null,
  publishedOnly = false,
): Promise<T | null> => readableKnowledgePageWithRelease(provider, page, viewer,
  await allKnowledgePageVersionsReadable(provider, page, viewer), publishedOnly)

/** Batch only the history proof. Published projection and live releases use the individual page rules. */
export const filterReadableKnowledgePages = async <T extends KnowledgePageRecord>(
  provider: KnowledgeProvider, pages: readonly T[], viewer: DisclosureViewer | null,
  publishedProjection: boolean,
): Promise<T[]> => {
  const readRestrictedIds = provider.pageIdsWithUnreadableVersions
  const restrictedByOrganization = new Map<string, ReadonlySet<string>>()
  if (readRestrictedIds && viewer && viewer.kind !== 'denied') {
    const pageIdsByOrganization = new Map<string, string[]>()
    for (const page of pages) {
      const ids = pageIdsByOrganization.get(page.organizationId)
      if (ids) ids.push(page.id)
      else pageIdsByOrganization.set(page.organizationId, [page.id])
    }
    await Promise.all(Array.from(pageIdsByOrganization, async ([organizationId, pageIds]) => {
      restrictedByOrganization.set(organizationId, await readRestrictedIds(organizationId, pageIds, viewer))
    }))
  }
  const readable = await Promise.all(pages.map(async page => {
    const restricted = restrictedByOrganization.get(page.organizationId)
    const allVersionsReadable = restricted ? !restricted.has(page.id)
      : await allKnowledgePageVersionsReadable(provider, page, viewer)
    return publishedProjection
      ? readableKnowledgePageWithRelease(provider, page, viewer, allVersionsReadable, false)
      : allVersionsReadable ? page : null
  }))
  return readable.filter((page): page is NonNullable<typeof page> => page !== null)
}
