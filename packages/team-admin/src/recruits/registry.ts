import type { PortableAgentSkillPolicy } from '@nessie/knowledge'
import type { TeamInterface } from '@nessie/schemas'

import { advertisingAgent } from './advertising-agent.js'
import { FAMILY_RECRUITS } from './family/registry.js'
import {
  SALES_DIRECTOR_INSTRUCTIONS,
  SALES_DIRECTOR_NAME,
  SALES_DIRECTOR_PAGE_SKILL_SLUGS,
  SALES_DIRECTOR_PERSONALITY,
  SALES_DIRECTOR_ROLE,
  SALES_DIRECTOR_SKILL_SLUG,
} from './sales-director-instructions.js'
import type { NessieRecruit } from './types.js'

export type { NessieRecruit } from './types.js'

/*
 * The agents Nessie provides for a team to hire (docs/standards/nessie-recruits.md).
 * Each names the interface it is offered in: a work team is offered the work
 * recruits, a family the family's helpers.
 */

export const NESSIE_RECRUITS: readonly NessieRecruit[] = [
  {
    // Its research and client records are setup rows of their own, as before.
    access: [],
    instructions: SALES_DIRECTOR_INSTRUCTIONS,
    interface: 'work',
    key: 'sales-director',
    minimumAge: null,
    name: SALES_DIRECTOR_NAME,
    offeredTo: 'adults',
    personality: SALES_DIRECTOR_PERSONALITY,
    role: SALES_DIRECTOR_ROLE,
    skillSlug: SALES_DIRECTOR_SKILL_SLUG,
    pageSkillSlugs: SALES_DIRECTOR_PAGE_SKILL_SLUGS,
    setupSteps: ['project_channel', 'clients_role', 'research', 'client_records_connected', 'client_records'],
  },
  advertisingAgent,
  ...FAMILY_RECRUITS,
]

export const findNessieRecruit = (key: string): NessieRecruit | null =>
  NESSIE_RECRUITS.find((recruit) => recruit.key === key) ?? null

/** The recruits a team of this interface is offered, in shelf order. */
export const nessieRecruitsOfferedIn = (teamInterface: TeamInterface): readonly NessieRecruit[] =>
  NESSIE_RECRUITS.filter((recruit) => recruit.interface === teamInterface)

/**
 * The hired agent's skill choices: every published skill as usual, and the
 * recruit's own read at the start of every task. The hire runs only while that
 * skill and its page skills are published (`readRecruitSkillPublication`): a
 * run of an agent whose always-read skill is unavailable is refused, and an
 * index whose pages cannot be read sends the agent nowhere.
 */
export const recruitSkillPolicy = (recruit: NessieRecruit): PortableAgentSkillPolicy => ({
  mode: 'all_published',
  selections: recruit.skillSlug ? [{ loadMode: 'always', slug: recruit.skillSlug }] : [],
})
