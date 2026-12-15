import type { PlatformSkillPage, PlatformSkillVersion } from '@nessie/schemas'
import type { KnowledgePageRecord, KnowledgeVersionRecord } from '../../../facades/knowledge/hooks'

/** Adapt only presentation fields; platform documents never enter a tenant KnowledgeSpace. */
export const skillDocumentVersion = (version: PlatformSkillVersion): KnowledgeVersionRecord => ({
  ...version, attachmentId: null, bodyRef: null, policyChainTrace: [], sourceContentHash: null,
  sourceRef: `platform-skill-version:${version.id}`, visibilityReason: 'platform-superuser',
})

export const skillDocument = (page: PlatformSkillPage): KnowledgePageRecord => ({
  ...page, labels: [], latestVersion: page.latestVersion ? skillDocumentVersion(page.latestVersion) : null,
  metadata: null, policyChainTrace: [], position: 0,
  publishedVersion: page.publishedVersion ? skillDocumentVersion(page.publishedVersion) : null,
  sourceRef: `platform-skill-page:${page.id}`, spaceId: page.skillId, summary: null,
  visibilityReason: 'platform-superuser',
})

export const skillFolder = (id: string, title: string, summary: string | null = null): KnowledgePageRecord => ({
  createdAt: '', id, kind: 'folder', labels: [], latestVersion: null, metadata: null, parentPageId: null,
  policyChainTrace: [], position: 0, publishedVersion: null, publishedVersionId: null,
  sourceRef: 'platform-skill-folder', spaceId: '', status: 'published', summary, title,
  updatedAt: '', visibilityReason: 'platform-superuser',
})

/** Resolve structural Markdown URLs relative to the open document, within this one bundle. */
export const referencePage = (href: string | undefined, current: PlatformSkillPage, pages: PlatformSkillPage[]) => {
  if (!href || /^[a-z][a-z0-9+.-]*:/iu.test(href) || href.startsWith('//') || href.startsWith('#')) return undefined
  let decoded: string
  try { decoded = decodeURIComponent(href.split('#')[0]!) } catch { return undefined }
  if (decoded.startsWith('/') || /[\\\u0000-\u001f:%?#]/u.test(decoded)) return undefined
  const segments = current.path.split('/').slice(0, -1)
  for (const segment of decoded.split('/')) {
    if (!segment || segment === '..' || segment === '.') return undefined
    segments.push(segment)
  }
  return pages.find((page) => page.path === segments.join('/') && page.kind === 'document'
    && page.status !== 'archived')
}
