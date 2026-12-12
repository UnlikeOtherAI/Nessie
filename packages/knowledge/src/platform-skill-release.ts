import { assertBundlePath } from './document-primitives.js'

export class PlatformSkillError extends Error {
  constructor(public readonly status: number, message: string) { super(message) }
}

type PlatformReleaseDocument = { pageId: string; versionId: string }

export const releaseDocuments = (value: unknown): Record<string, PlatformReleaseDocument> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PlatformSkillError(409,
    'Invalid skill release')
  const result: Record<string, PlatformReleaseDocument> = Object.create(null) as Record<string, PlatformReleaseDocument>
  for (const [path, doc] of Object.entries(value)) {
    assertBundlePath(path)
    if (!doc || typeof doc !== 'object' || !('pageId' in doc) || !('versionId' in doc)
      || typeof doc.pageId !== 'string' || typeof doc.versionId !== 'string') {
      throw new PlatformSkillError(409, 'Invalid skill release document')
    }
    result[path] = { pageId: doc.pageId, versionId: doc.versionId }
  }
  return result
}
