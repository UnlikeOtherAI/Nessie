import { parseDocumentPackage } from '@nessie/schemas'
import { KnowledgeConflictError } from './errors.js'
import { validateWireframePackage } from './wireframe-validation.js'

/** All provider entry points enforce the format, including generic agent writes. */
export const assertPackageContent = (kind: string, input: {
  body?: string | null
  bodyRef?: string | null
  attachmentId?: string | null
}, required = false): void => {
  if (kind !== 'package') return
  if (input.bodyRef || input.attachmentId) {
    throw new KnowledgeConflictError('Packages store editable files, not attachments or external body references')
  }
  if (input.body === undefined && !required) return
  if (!input.body) throw new KnowledgeConflictError('A package needs its editable file content')
  try {
    validateWireframePackage(parseDocumentPackage(input.body))
  } catch (error) {
    throw new KnowledgeConflictError(error instanceof Error ? error.message : 'Invalid wireframe package')
  }
}
