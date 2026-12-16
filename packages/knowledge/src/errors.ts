export class KnowledgeConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KnowledgeConflictError'
  }
}

// Preserve only the outcome for the requested version, never a different
// version's ID or any content from a destination the caller may not see.
export class KnowledgePublicationConflictError extends KnowledgeConflictError {
  constructor(message: string, readonly publication: 'current' | 'newer' | 'not_current') {
    super(message)
    this.name = 'KnowledgePublicationConflictError'
  }
}

export class KnowledgeFileVersionConflictError extends KnowledgeConflictError {
  constructor() {
    super('The file changed after this editor opened')
    this.name = 'KnowledgeFileVersionConflictError'
  }
}

export class ProjectDocumentsUnavailableError extends KnowledgeConflictError {
  constructor() {
    super('Project not found')
    this.name = 'ProjectDocumentsUnavailableError'
  }
}

export const isKnowledgeConflictError = (
  error: unknown,
): error is KnowledgeConflictError => error instanceof KnowledgeConflictError

export type KnowledgeAnnotationErrorCode = 'not_found' | 'forbidden' | 'invalid'

// Raised by the annotations service so callers (API routes, worker tools) can map
// a single failure mode to the right transport response without leaking Prisma.
export class KnowledgeAnnotationError extends Error {
  readonly code: KnowledgeAnnotationErrorCode

  constructor(code: KnowledgeAnnotationErrorCode, message: string) {
    super(message)
    this.name = 'KnowledgeAnnotationError'
    this.code = code
  }
}

export const isKnowledgeAnnotationError = (
  error: unknown,
): error is KnowledgeAnnotationError => error instanceof KnowledgeAnnotationError
