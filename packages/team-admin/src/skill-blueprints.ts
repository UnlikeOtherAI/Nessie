import { BUILTIN_TOOL_IDS } from '@nessie/runtime'
import { TOOL_CATEGORIES } from '@nessie/schemas'

/**
 * Curated skills are blueprints in code, one row per organisation, the
 * global-agent pattern (docs/standards/skills.md → "The model"). A blueprint
 * added here appears in every organisation's directory on its next read,
 * read-only ("Provided by Nessie"), without a migration. There are none yet:
 * the first, "Check against the rules", lands with `rule_check`.
 */

export type SkillBlueprint = {
  /** Unique across blueprints; the row's `curatedSlug`, and its `slug` unless a custom skill took it first. */
  slug: string
  name: string
  description: string
  instructions: string
  /** Operation ids or `group:<category>` entries, in priority order; every id must exist in this build. */
  toolIds: readonly string[]
  rules: readonly string[]
  references?: readonly { name: string; body: string }[]
}

const BLUEPRINTS: readonly SkillBlueprint[] = []

export const listSkillBlueprints = (): readonly SkillBlueprint[] => BLUEPRINTS

export const getSkillBlueprint = (slug: string): SkillBlueprint | undefined =>
  BLUEPRINTS.find((blueprint) => blueprint.slug === slug)

/** A custom skill may not take a blueprint's slug: the curated row owns it. */
export const isReservedSkillSlug = (slug: string): boolean => getSkillBlueprint(slug) !== undefined

const GROUP_PREFIX = 'group:'

/**
 * The tool ids a skill may ask for in this installation: every builtin, and
 * every catalog category as `group:<id>`. A connector's operations are
 * projected per organisation and are not known here.
 */
export const isKnownSkillToolId = (toolId: string): boolean =>
  toolId.startsWith(GROUP_PREFIX)
    ? TOOL_CATEGORIES.some((category) => category.id === toolId.slice(GROUP_PREFIX.length))
    : BUILTIN_TOOL_IDS.has(toolId)
