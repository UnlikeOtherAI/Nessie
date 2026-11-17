import { z } from 'zod'
import { TeamIdSchema } from '@nessie/executor-protocol/ids'

export const NavigationSectionIdSchema = z.enum([
  'channels', 'comms', 'finance', 'projects', 'dev', 'knowledge', 'tables', 'admin', 'search',
])
export const NavigationEntryIdSchema = z.union([
  NavigationSectionIdSchema,
  z.string().regex(/^project:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
])
export const NavigationOrderSchema = z.array(NavigationEntryIdSchema).max(80)
  .refine(items => new Set(items).size === items.length, 'Navigation entries must be unique')
export const TeamNavigationPreferencesSchema = z.record(TeamIdSchema, NavigationOrderSchema)
export const UpdateNavigationSectionsSchema = z.object({
  teamId: TeamIdSchema,
  order: NavigationOrderSchema,
}).strict()
export type NavigationSectionId = z.infer<typeof NavigationSectionIdSchema>
export type NavigationOrder = z.infer<typeof NavigationOrderSchema>
