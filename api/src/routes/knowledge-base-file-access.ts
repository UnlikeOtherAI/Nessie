import type { KnowledgePageVersionRecord, SpaceViewer } from '@nessie/knowledge'
import type { KnowledgeAccess } from '../mcp/tool-context.js'

/**
 * The version half of a document read. The caller has already admitted the
 * page (its space or a share, then its whole history); each version is then
 * checked against this viewer's source boundary. The version list, the
 * downloads, the previews and the paired-agent document tools all read
 * versions through these two functions.
 */
type VersionAccess = Pick<KnowledgeAccess, 'provider' | 'canReadVersion'>

/** Every version of an admitted page this viewer may read, newest first. */
export const readableKnowledgePageVersions = async (
  access: VersionAccess, organizationId: string, viewer: SpaceViewer, pageId: string,
): Promise<KnowledgePageVersionRecord[]> => {
  const versions = await access.provider.listVersions(organizationId, pageId)
  return versions.filter(version => access.canReadVersion(viewer, version))
}

/** One exact immutable version of an admitted page, or null when it is missing or not readable. */
export const readableKnowledgePageVersion = async (
  access: VersionAccess, organizationId: string, viewer: SpaceViewer, pageId: string, versionId: string,
): Promise<KnowledgePageVersionRecord | null> => {
  const versions = await access.provider.listVersions(organizationId, pageId, versionId)
  const version = versions.find(candidate => candidate.id === versionId)
  return version !== undefined && access.canReadVersion(viewer, version) ? version : null
}

/** Download, preview and search all judge the same exact immutable version. */
export const canReadKnowledgeFileVersion = async (
  access: VersionAccess, organizationId: string, viewer: SpaceViewer, pageId: string, versionId: string,
): Promise<boolean> => (await readableKnowledgePageVersion(access, organizationId, viewer, pageId, versionId)) !== null
