import type { createKnowledgeAccess } from './knowledge-base-access.js'

type Access = ReturnType<typeof createKnowledgeAccess>
/** Download, preview and search all judge the same exact immutable version. */
export const canReadKnowledgeFileVersion = async (
  access: Pick<Access, 'provider' | 'canReadVersion'>, organizationId: string,
  viewer: Awaited<ReturnType<Access['buildViewer']>>, pageId: string, versionId: string,
): Promise<boolean> => {
  const versions = await access.provider.listVersions(organizationId, pageId, versionId)
  const version = versions.find(candidate => candidate.id === versionId)
  return version !== undefined && access.canReadVersion(viewer, version)
}
