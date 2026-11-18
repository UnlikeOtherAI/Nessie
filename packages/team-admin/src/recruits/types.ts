import type {
  AgentPackageSetupStep,
  NessieRecruitAccess,
  NessieRecruitKey,
  NessieRecruitOfferedTo,
  TeamInterface,
  ToolCategoryId,
} from '@nessie/schemas'

/*
 * A recruit: an agent definition in code that a team hires
 * (docs/standards/nessie-recruits.md). Hiring one makes an ordinary shared
 * agent of the hirer's team through `createAgentRecord`, which the team then
 * owns and edits like any other. Its instructions are the exported strings,
 * used as written.
 */
export type NessieRecruit = {
  /**
   * What its job needs beyond the tools it keeps, in its setup list as one
   * row each; the person who hires it may grant them with the hire. Empty for
   * a recruit whose job needs nothing more.
   */
  access: readonly NessieRecruitAccess[]
  /** `AGENTS.md` of the hired agent. */
  instructions: string
  /** The interface it is offered in: a team is offered only its own interface's recruits. */
  interface: TeamInterface
  key: NessieRecruitKey
  /**
   * The hired agent starts with "members may start a chat" on: every member
   * of the hiring team may start their own conversation with it
   * (docs/standards/agent-ownership.md → "Members may start a chat").
   * Absent is off, as for the Sales Director.
   */
  membersMayStartChat?: boolean
  /** The youngest age it is meant for, shown in the store; null when it names none. Not enforced. */
  minimumAge: number | null
  name: string
  /** Who it is meant for, shown in the store. Not enforced. */
  offeredTo: NessieRecruitOfferedTo
  /** `personality.md` of the hired agent. */
  personality: string
  role: string
  /** The platform skill the agent reads at the start of every task. */
  skillSlug: string
  /** The skills holding the pages that skill's index names. The agent reads them on demand. */
  pageSkillSlugs: readonly string[]
  /**
   * The rows of its setup list besides the skill's own and one per `access`
   * (`setup.ts`): the steps a package may name.
   */
  setupSteps: readonly AgentPackageSetupStep[]
  /**
   * The tool categories a hire keeps; every other default builtin starts
   * switched off. Absent: the ordinary defaults, with no tool policy written.
   * Either way a hire never grants an explicit-grant tool.
   */
  toolCategories?: readonly ToolCategoryId[]
}
