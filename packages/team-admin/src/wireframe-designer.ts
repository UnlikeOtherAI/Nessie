import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import type { GlobalAgentBlueprint } from './global-agent-blueprints.js'
import { WEB_DESIGNER_PROMPT } from './web-designer-prompt.js'

/** The stored slug predates HTML pages. People know this agent as the Web Designer. */
export const WIREFRAME_DESIGNER_SLUG = 'wireframe-designer'

const allowed = new Set(['wireframe_package_read', 'wireframe_package_edit', 'html_file_read', 'html_file_edit',
  'kb_page_presence', 'skills_list', 'skill_read'])

export const WIREFRAME_DESIGNER_BLUEPRINT: GlobalAgentBlueprint = {
  slug: WIREFRAME_DESIGNER_SLUG,
  name: 'Web Designer',
  role: 'web designer',
  handoffSummary: 'designing websites as HTML pages, and clickable wireframe packages with their shared YAML components',
  buildSystemPrompt: () => WEB_DESIGNER_PROMPT,
  toolPolicy: Object.fromEntries(BUILTIN_TOOL_DEFINITIONS.filter(tool => !tool.requiresExplicitGrant)
    .map(tool => [tool.id, allowed.has(tool.id)])),
  identityToolIds: [],
  modelTier: 'low',
  // The person looks at an empty page until the writing begins, and can ask for another change right after it.
  thinking: 'quick',
  effort: 'low',
  home: 'per_user_dm',
  allowsSelfTriggers: false,
  avatarBackgroundColor: '#587161',
}
