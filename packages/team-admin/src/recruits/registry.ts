import type { PortableAgentSkillPolicy } from '@nessie/knowledge'
import type { NessieRecruitKey } from '@nessie/schemas'

import {
  SALES_DIRECTOR_INSTRUCTIONS,
  SALES_DIRECTOR_NAME,
  SALES_DIRECTOR_PERSONALITY,
  SALES_DIRECTOR_ROLE,
  SALES_DIRECTOR_SKILL_SLUG,
} from './sales-director-instructions.js'

/*
 * The agents Nessie provides for a team to hire (docs/standards/nessie-recruits.md).
 * A recruit is a definition, not an agent: hiring one makes an ordinary shared
 * agent of the hirer's team through `createAgentRecord`, which the team then
 * owns and edits like any other. Its instructions are the exported strings,
 * used as written.
 */

export type NessieRecruit = {
  /** `AGENTS.md` of the hired agent. */
  instructions: string
  key: NessieRecruitKey
  name: string
  /** `personality.md` of the hired agent. */
  personality: string
  role: string
  /** The platform skill the agent reads at the start of every task. */
  skillSlug: string
}

export const NESSIE_RECRUITS: readonly NessieRecruit[] = [
  {
    instructions: SALES_DIRECTOR_INSTRUCTIONS,
    key: 'sales-director',
    name: SALES_DIRECTOR_NAME,
    personality: SALES_DIRECTOR_PERSONALITY,
    role: SALES_DIRECTOR_ROLE,
    skillSlug: SALES_DIRECTOR_SKILL_SLUG,
  },
]

export const findNessieRecruit = (key: string): NessieRecruit | null =>
  NESSIE_RECRUITS.find((recruit) => recruit.key === key) ?? null

/**
 * The hired agent's skill choices: every published skill as usual, and the
 * recruit's own read at the start of every task. The hire runs only while that
 * skill is published (`readRecruitSkillPublication`): a run of an agent whose
 * always-read skill is unavailable is refused.
 */
export const recruitSkillPolicy = (recruit: NessieRecruit): PortableAgentSkillPolicy => ({
  mode: 'all_published',
  selections: [{ loadMode: 'always', slug: recruit.skillSlug }],
})
