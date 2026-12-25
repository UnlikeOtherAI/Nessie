import { z } from 'zod'
import { TeamIdSchema } from '@nessie/executor-protocol/ids'

export const NavigationSectionIdSchema = z.enum([
  'channels', 'comms', 'finance', 'projects', 'dev', 'knowledge', 'tables', 'admin', 'search',
])
// Tables is a saved navigation entry within Docs. Only rail sections have an access rule.
export const WorkSectionSchema = NavigationSectionIdSchema.exclude(['tables'])
export const ConfigurableTeamSectionSchema = WorkSectionSchema.exclude(['knowledge', 'channels'])
export const configurableTeamSections = ConfigurableTeamSectionSchema.options
export type ConfigurableTeamSection = z.infer<typeof ConfigurableTeamSectionSchema>
export type TeamSectionPolicy = {
  defaults: ConfigurableTeamSection[]
  overrides: Partial<Record<ConfigurableTeamSection, boolean>>
}
export const allowedTeamSections = ({ defaults, overrides }: TeamSectionPolicy) =>
  configurableTeamSections.filter(section => overrides[section] ?? defaults.includes(section))

/** Nessie Family's own tabs (`admin/src/navigation/family-sections.json`), which a person orders the same way. */
export const FamilyNavigationIdSchema = z.enum([
  'family-home', 'family-chat', 'family-lists', 'family-calendar', 'family-notes', 'family-helpers', 'family-safe',
  'family-parents', 'family-me', 'family-help',
])

export const NavigationEntryIdSchema = z.union([
  NavigationSectionIdSchema,
  FamilyNavigationIdSchema,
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
