import { canonicalExecutorJson } from '@nessie/schemas'
import { z } from 'zod'
import type { SavePageInput } from './hooks'

export const PageCreationInputSchema = z.object({
  title: z.string(), body: z.string().nullable().optional(), changeComment: z.string().nullable().optional(),
  kind: z.enum(['document', 'folder', 'package']).optional(), labels: z.array(z.string()).optional(),
  metadata: z.record(z.unknown()).nullable().optional(), parentPageId: z.string().uuid().nullable().optional(),
  summary: z.string().nullable().optional(),
}).strict()
const RecoverySchema = z.object({ key: z.string().uuid(), originalInput: PageCreationInputSchema }).strict()

export type PageCreationRecovery = z.infer<typeof RecoverySchema>

/** Corrupt recovery references are inert; never replace their operation key. */
export const readPageCreationRecovery = (value: unknown): PageCreationRecovery | undefined => {
  if (value === undefined) return undefined
  return RecoverySchema.parse(value)
}

/** The server's content proof excludes location, using the original wire JSON unchanged. */
export const pageCreationContentHash = async (input: SavePageInput & { position?: number }): Promise<string> => {
  const content = { ...input }
  delete content.parentPageId
  delete content.position
  const wire: unknown = JSON.parse(JSON.stringify(content))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalExecutorJson(wire)))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
