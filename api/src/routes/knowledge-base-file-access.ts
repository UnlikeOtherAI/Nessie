import {
  readableKnowledgePageVersion as findReadableVersion,
  readableKnowledgePageVersions as listReadableVersions,
  type KnowledgePageVersionRecord,
  type SpaceViewer,
} from '@nessie/knowledge'
import type { KnowledgeAccess } from '../services/knowledge-reader.js'

/**
 * The route-side adapters of the two version readers in `@nessie/knowledge`,
 * which the agent's `kb_page_versions` calls too. They take the access object
 * and the `SpaceViewer` the routes already hold; which versions a reader may
 * see is decided there, once. The caller has already admitted the page (its
 * space or a share, then its whole history).
 */
type VersionAccess = Pick<KnowledgeAccess, 'provider' | 'buildDisclosureViewer'>

/** Every version of an admitted page this viewer may read, newest first. */
export const readableKnowledgePageVersions = async (
  access: VersionAccess, organizationId: string, viewer: SpaceViewer, pageId: string,
): Promise<KnowledgePageVersionRecord[]> =>
  listReadableVersions(access.provider, organizationId, pageId, access.buildDisclosureViewer(viewer))

/** One exact immutable version of an admitted page, or null when it is missing or not readable. */
export const readableKnowledgePageVersion = async (
  access: VersionAccess, organizationId: string, viewer: SpaceViewer, pageId: string, versionId: string,
): Promise<KnowledgePageVersionRecord | null> =>
  findReadableVersion(access.provider, organizationId, pageId, versionId, access.buildDisclosureViewer(viewer))

/** Download, preview and search all judge the same exact immutable version. */
export const canReadKnowledgeFileVersion = async (
  access: VersionAccess, organizationId: string, viewer: SpaceViewer, pageId: string, versionId: string,
): Promise<boolean> => (await readableKnowledgePageVersion(access, organizationId, viewer, pageId, versionId)) !== null
