import { BUILTIN_TOOL_DEFINITIONS, type BuiltinToolDefinition } from '@nessie/runtime'
import type { ToolCategoryId } from '@nessie/schemas'

/**
 * The skill readers an agent made for one job keeps, whatever its categories:
 * a method can be a platform skill, and a skill's pages are read with them.
 */
const SKILL_READER_TOOL_IDS = new Set(['skill_read', 'skills_list'])

/**
 * The tool policy of an agent made in code for one job: a hired recruit
 * (docs/standards/nessie-recruits.md → "Tools") or a ready-made sub-agent
 * (docs/standards/specialist-teams.md → "Ready-made sub-agents"). It keeps
 * every ordinary builtin in the named categories and the skill readers, and
 * switches every other ordinary builtin off. An explicit-grant tool is never
 * written: it stays off until a person grants it, where any agent's is granted.
 */
export const toolPolicyKeepingCategories = (
  keep: readonly ToolCategoryId[],
  definitions: readonly BuiltinToolDefinition[] = BUILTIN_TOOL_DEFINITIONS,
): Record<string, boolean> => {
  const policy: Record<string, boolean> = {}
  for (const tool of definitions) {
    // A shared agent never holds a Personal Assistant's own tools; nothing to switch off.
    if (tool.requiresExplicitGrant || tool.personalAssistantOnly || SKILL_READER_TOOL_IDS.has(tool.id)) continue
    if (!keep.includes(tool.category)) policy[tool.id] = false
  }
  return policy
}
