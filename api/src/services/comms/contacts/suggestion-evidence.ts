import type { CommsContactSuggestion as SuggestionRow } from '@prisma/client'
import { CommsContactEvidenceSchema, type CommsContactEvidence } from '@nessie/schemas'

const EvidenceListSchema = CommsContactEvidenceSchema.array()

export const suggestionEvidence = (row: Pick<SuggestionRow, 'evidence'>): CommsContactEvidence[] =>
  EvidenceListSchema.parse(row.evidence)
