import type { CommsContactSuggestion as SuggestionRow } from '@prisma/client'
import { CommsContactEvidenceSchema, type CommsContactEvidence } from '@nessie/schemas'
import { z } from 'zod'

const EvidenceListSchema = z.array(CommsContactEvidenceSchema)

/** Parse the persisted evidence shape shared by suggestion views and maintenance. */
export const suggestionEvidence = (row: Pick<SuggestionRow, 'evidence'>): CommsContactEvidence[] =>
  EvidenceListSchema.parse(row.evidence)
