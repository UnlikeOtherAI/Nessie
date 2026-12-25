import type { ToolCategoryId } from '@nessie/schemas'
import {
  AgentPackageSchema, type AgentPackage, type AgentPackageAgent, type AgentPackageLevel,
} from '@nessie/schemas/agent-packages'
import { packageProblems, slugFromName, withPackageAgent } from './agent-template-view'

const slugs = (value: string): string[] => value.split(/[\s,]+/u).map((slug) => slug.trim()).filter(Boolean)

type TemplateMemberDraft = {
  name: string
  role: string
  instructions: string
  personality: string
  level: AgentPackageLevel | ''
  skill: string
  pageSkills: string
  categories: readonly ToolCategoryId[]
  limitTools: boolean
  handedBy: readonly { from: string; purpose: string }[]
}

/** Keep settings and exact tool and skill selections that the form does not edit. */
export function packageWithMember(
  pkg: AgentPackage, existing: AgentPackageAgent | undefined, draft: TemplateMemberDraft,
) {
  const { name, role, instructions, personality, level, skill, pageSkills, categories, limitTools, handedBy } = draft
  const exactTools = Boolean(existing?.tools || existing?.apps)
  const exactSkills = Boolean(existing?.skillPolicy)
  const id = existing?.id ?? slugFromName(name, new Set(pkg.agents.map((agent) => agent.id)), 30)
  const agent: AgentPackageAgent = {
    // Everything this form does not edit travels on as it came: settings, exact tools, documents, checklists.
    ...(existing ?? {}),
    id,
    instructions: instructions.trim(),
    name: name.trim(),
    personality: personality.trim(),
    role: role.trim(),
  }
  // A cleared choice is an absent field, never an empty one.
  if (level) agent.level = level
  else delete agent.level
  if (!exactSkills && skill.trim()) agent.skill = skill.trim()
  else delete agent.skill
  if (!exactSkills && skill.trim() && slugs(pageSkills).length > 0) agent.pageSkills = slugs(pageSkills)
  else delete agent.pageSkills
  if (!exactTools && limitTools) agent.toolCategories = [...categories]
  else delete agent.toolCategories
  return withPackageAgent(pkg, agent,
    handedBy.map((link) => ({ from: link.from, purpose: link.purpose.trim() })))
}

export function validateTemplatePackage(next: AgentPackage) {
  const problems = packageProblems(next)
  if (problems.length > 0) return { problems }
  const parsed = AgentPackageSchema.safeParse(next)
  if (!parsed.success) return {
    problems: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
  }
  return { data: parsed.data }
}
