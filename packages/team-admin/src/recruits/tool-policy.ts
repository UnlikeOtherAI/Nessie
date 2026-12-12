import { BUILTIN_TOOL_DEFINITIONS, type BuiltinToolDefinition } from '@nessie/runtime'

import { toolPolicyKeepingCategories } from '../category-tool-policy.js'
import type { NessieRecruit } from './types.js'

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
): Record<string, boolean> | undefined =>
  recruit.toolCategories ? toolPolicyKeepingCategories(recruit.toolCategories, definitions) : undefined
