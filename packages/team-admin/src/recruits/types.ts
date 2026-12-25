import type {
  NessieRecruitAccess,
  NessieRecruitKey,
  NessieRecruitOfferedTo,
  TeamInterface,
  ToolCategoryId,
} from '@nessie/schemas'
import type { AgentPackageSetupStep } from '@nessie/schemas/agent-packages'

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
   * A hire starts open to the team's people: each may chat with it one to one
   * (docs/standards/agent-member-conversations.md). Absent: only an admin, or
   * its owner, starts a chat with it, as for any shared agent. An admin can
   * change it afterwards either way.
   */
  memberConversations?: boolean
  /** The youngest age it is meant for, shown in the store; null when it names none. Not enforced. */
  minimumAge: number | null
  name: string
  /** Who it is meant for, shown in the store. Not enforced. */
  offeredTo: NessieRecruitOfferedTo
  /** `personality.md` of the hired agent. */
  personality: string
  role: string
  /** The platform skill the agent reads at the start of every task. */
  skillSlug: string | null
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
