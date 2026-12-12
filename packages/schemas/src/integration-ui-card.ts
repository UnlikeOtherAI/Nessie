import { z } from 'zod'
import { NonEmptyStringSchema } from '@nessie/executor-protocol/schema-primitives'

export const IntegrationUiCardKindSchema = z.enum(['integration', 'security_review', 'project_board'])

export const IntegrationUiCardStatusSchema = z.enum([
  'idle',
  'queued',
  'running',
  'needs_setup',
  'completed',
  'failed',
  'warning',
])
export type IntegrationUiCardStatus = z.infer<typeof IntegrationUiCardStatusSchema>

export const IntegrationUiCardActionSchema = z.object({
  label: NonEmptyStringSchema,
  href: z.string().min(1).optional(),
  type: z.literal('link').default('link'),
  variant: z.enum(['primary', 'secondary']).optional(),
})
export type IntegrationUiCardAction = z.infer<typeof IntegrationUiCardActionSchema>

export const IntegrationUiCardFieldSchema = z.object({
  label: NonEmptyStringSchema,
  value: NonEmptyStringSchema,
})
export type IntegrationUiCardField = z.infer<typeof IntegrationUiCardFieldSchema>

export const IntegrationUiCardSchema = z.object({
  kind: IntegrationUiCardKindSchema,
  productSlug: NonEmptyStringSchema.optional(),
  // Distinguishes a narrated reasoning step ('activity') from a result card
  // ('result') so an external-agent assistant turn can render its activities as
  // a collapsed plan/timeline while result cards stay flat. Additive/optional:
  // producers that omit it (and every non-external card) render as flat cards.
  role: z.enum(['activity', 'result']).optional(),
  title: NonEmptyStringSchema,
  status: IntegrationUiCardStatusSchema,
  summary: z.string().optional(),
  fields: z.array(IntegrationUiCardFieldSchema).optional(),
  actions: z.array(IntegrationUiCardActionSchema).optional(),
})
export type IntegrationUiCard = z.infer<typeof IntegrationUiCardSchema>
