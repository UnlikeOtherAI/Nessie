import type { SubAgentTemplateKey, ToolCategoryId } from '@nessie/schemas'

import {
  RESEARCHER_INSTRUCTIONS,
  RESEARCHER_NAME,
  RESEARCHER_PERSONALITY,
  RESEARCHER_PURPOSE,
  RESEARCHER_ROLE,
} from './researcher.js'

/*
 * A ready-made sub-agent: an agent definition in code that a person adds to
 * one of their agents (docs/standards/specialist-teams.md → "Ready-made
 * sub-agents"). Adding one makes an ordinary agent through
 * `createAgentRecord` and connects it with the ordinary relationship writer,
 * so everything after the press is an ordinary agent and an ordinary
 * relationship. It is to one agent what a recruit is to a team
 * (docs/standards/nessie-recruits.md): a recruit is hired once per team from
 * the Agent Store and works from a published skill; a ready-made sub-agent is
 * made per coordinator and carries its whole method in its instructions.
 */
export type SubAgentTemplate = {
  /** `AGENTS.md` of the sub-agent. */
  instructions: string
  key: SubAgentTemplateKey
  name: string
  /** `personality.md` of the sub-agent. */
  personality: string
  /** The relationship's purpose, which its coordinator reads in its roster. */
  purpose: string
  role: string
  /**
   * The tool categories it keeps; every other ordinary builtin starts
   * switched off. An explicit-grant tool is never granted by adding one.
   */
  toolCategories: readonly ToolCategoryId[]
}

export const SUB_AGENT_TEMPLATES: readonly SubAgentTemplate[] = [
  {
    instructions: RESEARCHER_INSTRUCTIONS,
    key: 'researcher',
    name: RESEARCHER_NAME,
    personality: RESEARCHER_PERSONALITY,
    purpose: RESEARCHER_PURPOSE,
    role: RESEARCHER_ROLE,
    // Search and page reading work at once. The browser tools and deep
    // research are in these categories too, each behind its own grant.
    toolCategories: ['web', 'browser'],
  },
]

export const findSubAgentTemplate = (key: string): SubAgentTemplate | null =>
  SUB_AGENT_TEMPLATES.find((template) => template.key === key) ?? null
