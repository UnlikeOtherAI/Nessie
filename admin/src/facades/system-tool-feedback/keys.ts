import type { SystemToolFeedbackQuerySchema } from '@nessie/schemas'
import type { z } from 'zod'

const root = ['system-tool-feedback'] as const

/** Operational report reads share one invalidation family. */
export const systemToolFeedbackKeys = {
  all: root,
  list: (filters: z.infer<typeof SystemToolFeedbackQuerySchema>) => [...root, 'list', filters] as const,
  detail: (id?: string) => [...root, 'detail', id ?? null] as const,
}
