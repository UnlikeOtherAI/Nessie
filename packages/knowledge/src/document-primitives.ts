/** Scope-free document invariants shared by tenant Documents and platform guides. */
export class DocumentStructureError extends Error {}
export const assertFolderHasNoContent = (
  kind: string, input: { body?: string | null; bodyRef?: string | null; attachmentId?: string | null },
): void => {
  if (kind === 'folder' && (input.body || input.bodyRef || input.attachmentId)) {
    throw new DocumentStructureError('A folder page cannot carry content')
  }
}

export const sliceDocumentRevision = (
  body: string, input: { offset?: unknown; limit?: unknown },
): { body: string; offset: number; end: number; totalCharacters: number; nextOffset: number | null } => {
  const rawOffset = Number(input.offset)
  const offset = Math.min(Number.isSafeInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0, body.length)
  const rawLimit = Number(input.limit)
  const limit = Number.isSafeInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 20_000) : 12_000
  const end = Math.min(offset + limit, body.length)
  return { body: body.slice(offset, end), offset, end, totalCharacters: body.length,
    nextOffset: end < body.length ? end : null }
}

/** Platform paths are literal bundle-relative names, never URLs or filesystem escapes. */
export const assertBundlePath = (path: string): string => {
  if (!path || path.length > 500 || /[\\\u0000-\u001f:%?#]/u.test(path)
    || path.startsWith('/') || path.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new DocumentStructureError('Reference must be a relative path inside this skill bundle')
  }
  return path
}

export const assertDocumentFilename = (title: string): string => {
  assertBundlePath(title)
  if (title.includes('/')) throw new DocumentStructureError('Document titles must be a single path segment')
  return title
}
