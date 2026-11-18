import { BUILTIN_TOOL_DEFINITIONS, type BuiltinToolDefinition } from '@nessie/runtime'

import type { NessieRecruit } from './types.js'

/**
 * The skill readers every hired recruit keeps, whatever its categories: its
 * method is a platform skill, and a skill's pages are read with them.
 */
const SKILL_READER_TOOL_IDS = new Set(['skill_read', 'skills_list'])

/**
 * The tool policy a hire writes (docs/standards/nessie-recruits.md → "Tools").
 * A recruit that names its categories keeps every ordinary builtin in them and
 * the skill readers; every other ordinary builtin is switched off. An
 * explicit-grant tool is never written either way: it stays off until a person
 * grants it, where any agent's is granted. A recruit that names no categories
 * gets no policy and starts on the ordinary defaults.
 */
export const recruitToolPolicy = (
  recruit: NessieRecruit,
  definitions: readonly BuiltinToolDefinition[] = BUILTIN_TOOL_DEFINITIONS,
): Record<string, boolean> | undefined => {
  const keep = recruit.toolCategories
  if (!keep) return undefined
  const policy: Record<string, boolean> = {}
  for (const tool of definitions) {
    // A shared agent never holds a Personal Assistant's own tools; nothing to switch off.
    if (tool.requiresExplicitGrant || tool.personalAssistantOnly || SKILL_READER_TOOL_IDS.has(tool.id)) continue
    if (!keep.includes(tool.category)) policy[tool.id] = false
  }
  return policy
}
