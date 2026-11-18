import { z } from 'zod'

import { AgentModelTierSchema } from './agent-model-tiers.js'
import { AGENT_PACKAGE_SLUG as SLUG, AgentPackageKeySchema } from './agent-package-key.js'
import { CatalogContentReviewSchema } from './catalog-content-review.js'
import { NessieRecruitOfferedToSchema, type NessieRecruitSetupKind } from './nessie-recruits.js'
import { TeamInterfaceSchema } from './team-interface.js'
import { ToolCategoryIdSchema } from './tool-categories.js'

/*
 * An agent package: one lead agent and the sub-agents it works with, as one
 * unit (docs/standards/agent-templates.md). It is what Nessie's own store
 * shelf and ready-made sub-agents are published from, what a platform
 * superuser edits, and what travels as a ZIP. A package carries definitions
 * only: no person, team, credential, grant, conversation or picture.
 */

export const AGENT_PACKAGE_FORMAT = 1
/** The lead and everything below it. */
export const AGENT_PACKAGE_MAX_AGENTS = 12
/** Levels below the lead. A coordinator's own depth is added when it is used as a sub-agent. */
export const AGENT_PACKAGE_MAX_DEPTH = 2

export { AgentPackageKeySchema } from './agent-package-key.js'
/** One agent's name inside its package; also its folder in the ZIP. */
export const AgentPackageMemberIdSchema = z.string().min(1).max(30)
  .regex(SLUG, 'Use lower-case letters, digits and hyphens')
const SkillSlugSchema = z.string().min(1).max(120).regex(SLUG, 'Use a skill\'s slug')

/** `lowest`: the cheapest level the person adding it may choose. A named level is used only when they may choose it. */
export const AgentPackageLevelSchema = z.union([z.literal('lowest'), AgentModelTierSchema])
export type AgentPackageLevel = z.infer<typeof AgentPackageLevelSchema>

/**
 * The rows of a hired lead's setup list besides the skill's own and the one
 * per access its job needs, which is the definition's, never a package's
 * (docs/standards/nessie-recruits.md → "Access").
 */
export const AGENT_PACKAGE_SETUP_STEPS = [
  'project_channel', 'clients_role', 'research', 'client_records_connected', 'client_records',
] as const satisfies readonly Exclude<NessieRecruitSetupKind, 'skill_published' | 'access'>[]
export const AgentPackageSetupStepSchema = z.enum(AGENT_PACKAGE_SETUP_STEPS)
export type AgentPackageSetupStep = z.infer<typeof AgentPackageSetupStepSchema>

export const AgentPackageAgentSchema = z.object({
  id: AgentPackageMemberIdSchema,
  name: z.string().trim().min(1).max(80),
  /** A few words under its name: what it does. */
  role: z.string().trim().min(1).max(200),
  /** `AGENTS.md` of the agent it makes. */
  instructions: z.string().trim().min(1).max(20_000),
  /** `personality.md` of the agent it makes; may be empty. */
  personality: z.string().trim().max(20_000),
  /** Absent: the default level, like an agent made from the form. */
  level: AgentPackageLevelSchema.optional(),
  /**
   * The tool categories it keeps; every other ordinary tool starts switched
   * off. Absent: the ordinary tools every new agent has. No package ever
   * grants a tool that needs a person's explicit grant.
   */
  toolCategories: z.array(ToolCategoryIdSchema).max(40).optional(),
  /** The published skill it reads at the start of every task. */
  skill: SkillSlugSchema.optional(),
  /** The skills that hold that skill's pages, read on demand. */
  pageSkills: z.array(SkillSlugSchema).max(40).optional(),
}).strict()
export type AgentPackageAgent = z.infer<typeof AgentPackageAgentSchema>

/** `from` hands work to `to`; `purpose` is what `from` reads in its roster. */
export const AgentPackageLinkSchema = z.object({
  from: AgentPackageMemberIdSchema,
  to: AgentPackageMemberIdSchema,
  purpose: z.string().trim().min(1).max(1000),
}).strict()
export type AgentPackageLink = z.infer<typeof AgentPackageLinkSchema>

/** Where a package is offered: on the store shelf for a team to hire, or on every agent's Sub-agents tab. */
export const AGENT_PACKAGE_PLACEMENTS = ['store', 'sub_agent'] as const
export const AgentPackagePlacementSchema = z.enum(AGENT_PACKAGE_PLACEMENTS)
export type AgentPackagePlacement = z.infer<typeof AgentPackagePlacementSchema>

const AgentPackageShape = z.object({
  format: z.literal(AGENT_PACKAGE_FORMAT),
  key: AgentPackageKeySchema,
  placement: AgentPackagePlacementSchema,
  /** The interface whose teams are offered it. */
  interface: TeamInterfaceSchema,
  /** Who it is meant for, shown beside it. Not enforced. */
  offeredTo: NessieRecruitOfferedToSchema,
  /** The youngest age it is meant for; null when it names none. Not enforced. */
  minimumAge: z.number().int().positive().max(120).nullable(),
  /** One or two sentences where a person decides: what the lead does for them. */
  summary: z.string().trim().min(1).max(400),
  /**
   * `sub_agent` only: what the agent it is added to reads in its roster, when
   * to hand it work and what comes back.
   */
  purpose: z.string().trim().min(1).max(1000).optional(),
  /** `store` only: the lead's setup rows. */
  setupSteps: z.array(AgentPackageSetupStepSchema).max(AGENT_PACKAGE_SETUP_STEPS.length).optional(),
  /**
   * `store` only: the hired lead starts with "members may start a chat" on, so
   * every member of the hiring team may start their own conversation with it
   * (docs/standards/agent-templates.md). Absent is off.
   */
  membersMayStartChat: z.boolean().optional(),
  /** The agent a person hires or adds; the others are reached through `team`. */
  lead: AgentPackageMemberIdSchema,
  agents: z.array(AgentPackageAgentSchema).min(1).max(AGENT_PACKAGE_MAX_AGENTS),
  team: z.array(AgentPackageLinkSchema).max(AGENT_PACKAGE_MAX_AGENTS * 3),
}).strict()

type Shape = z.infer<typeof AgentPackageShape>

/**
 * What is wrong with a package's team, in sentences a person can act on. A
 * package is a tree or a diamond below its lead: nobody hands work to the
 * lead, nobody is left out, and nothing loops.
 */
export const agentPackageProblems = (pkg: Shape): string[] => {
  const problems: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const agent of pkg.agents) {
    if (ids.has(agent.id)) problems.push(`Two agents share the id "${agent.id}".`)
    ids.add(agent.id)
    const name = agent.name.trim().toLocaleLowerCase()
    if (names.has(name)) problems.push(`Two agents are named "${agent.name}". A team's agent names are unique.`)
    names.add(name)
    if (agent.pageSkills?.length && !agent.skill) {
      problems.push(`"${agent.name}" names page skills without the skill that points to them.`)
    }
  }
  if (!ids.has(pkg.lead)) problems.push(`The lead "${pkg.lead}" is not one of the agents.`)
  const below = new Map<string, string[]>()
  const seen = new Set<string>()
  for (const link of pkg.team) {
    if (!ids.has(link.from) || !ids.has(link.to)) {
      problems.push(`A link names an agent that is not in the package: ${link.from} to ${link.to}.`)
      continue
    }
    if (link.from === link.to) problems.push(`"${link.from}" cannot hand work to itself.`)
    if (link.to === pkg.lead) problems.push('Nobody in the package hands work to the lead.')
    const pair = `${link.from}>${link.to}`
    if (seen.has(pair)) problems.push(`The link from ${link.from} to ${link.to} is listed twice.`)
    seen.add(pair)
    below.set(link.from, [...(below.get(link.from) ?? []), link.to])
  }
  if (problems.length > 0) return problems

  // Depth-first from the lead: a loop is an agent met again on its own path.
  const depth = new Map<string, number>()
  const walk = (id: string, level: number, path: readonly string[]): void => {
    if (path.includes(id)) {
      problems.push(`The team loops: ${[...path, id].join(' to ')}.`)
      return
    }
    depth.set(id, Math.max(depth.get(id) ?? 0, level))
    for (const next of below.get(id) ?? []) walk(next, level + 1, [...path, id])
  }
  walk(pkg.lead, 0, [])
  if (problems.length > 0) return [...new Set(problems)]
  for (const agent of pkg.agents) {
    if (!depth.has(agent.id)) problems.push(`"${agent.name}" is not reached from the lead. Link it or remove it.`)
  }
  if (Math.max(0, ...depth.values()) > AGENT_PACKAGE_MAX_DEPTH) {
    problems.push(`The team is more than ${AGENT_PACKAGE_MAX_DEPTH} levels deep below its lead.`)
  }
  if (pkg.placement === 'sub_agent' && !pkg.purpose) {
    problems.push('A ready-made sub-agent needs a purpose: when to hand it work and what comes back.')
  }
  if (pkg.placement === 'sub_agent' && pkg.setupSteps?.length) {
    problems.push('Setup steps belong to an agent hired from the store, not to a sub-agent.')
  }
  if (pkg.placement === 'store' && pkg.purpose) {
    problems.push('A purpose belongs to a ready-made sub-agent, not to an agent hired from the store.')
  }
  if (pkg.placement === 'sub_agent' && pkg.membersMayStartChat) {
    problems.push('Members starting their own chat belongs to an agent hired from the store, not to a sub-agent.')
  }
  return problems
}

export const AgentPackageSchema = AgentPackageShape.superRefine((pkg, context) => {
  for (const message of agentPackageProblems(pkg)) context.addIssue({ code: z.ZodIssueCode.custom, message })
})
export type AgentPackage = z.infer<typeof AgentPackageSchema>

/** The lead of a valid package. */
export const agentPackageLead = (pkg: AgentPackage): AgentPackageAgent =>
  pkg.agents.find((agent) => agent.id === pkg.lead) as AgentPackageAgent

// --- The superuser's catalogue (Admin › Super users › Agent templates) -----

/**
 * Where a template's definition lives: `built_in` ships with Nessie and has
 * never been changed here; `changed` is a built-in a superuser has edited;
 * `added` exists only here.
 */
export const AGENT_TEMPLATE_ORIGINS = ['built_in', 'changed', 'added'] as const
export const AgentTemplateOriginSchema = z.enum(AGENT_TEMPLATE_ORIGINS)
export type AgentTemplateOrigin = z.infer<typeof AgentTemplateOriginSchema>

/**
 * What teams are offered right now: `shipped` is the definition in Nessie's
 * code, `published` a version published here, `none` nothing yet.
 */
export const AGENT_TEMPLATE_LIVE = ['shipped', 'published', 'none'] as const
export const AgentTemplateLiveSchema = z.enum(AGENT_TEMPLATE_LIVE)

export const AgentTemplateSummarySchema = z.object({
  key: AgentPackageKeySchema,
  name: z.string(),
  summary: z.string(),
  placement: AgentPackagePlacementSchema,
  interface: TeamInterfaceSchema,
  agentCount: z.number().int().positive(),
  origin: AgentTemplateOriginSchema,
  live: AgentTemplateLiveSchema,
  /** The working copy differs from what teams are offered. */
  hasUnpublishedChanges: z.boolean(),
  updatedAt: z.string().nullable(),
}).strict()
export type AgentTemplateSummary = z.infer<typeof AgentTemplateSummarySchema>

export const AgentTemplatesResponseSchema = z.object({
  templates: z.array(AgentTemplateSummarySchema),
}).strict()
export type AgentTemplatesResponse = z.infer<typeof AgentTemplatesResponseSchema>

/** A skill a package names, and whether a hire could read it today. */
export const AgentTemplateSkillSchema = z.object({
  slug: z.string(),
  published: z.boolean(),
  /** Null when this installation has no such skill. */
  skillId: z.string().uuid().nullable(),
}).strict()

export const AgentTemplateDetailSchema = z.object({
  key: AgentPackageKeySchema,
  origin: AgentTemplateOriginSchema,
  live: AgentTemplateLiveSchema,
  /** The working copy: what Save writes and Publish makes live. */
  draft: AgentPackageSchema,
  /** 0 while nothing is stored here; a save names the revision it read. */
  revision: z.number().int().nonnegative(),
  /** What teams are offered now; null when nothing is. */
  livePackage: AgentPackageSchema.nullable(),
  publishedNumber: z.number().int().positive().nullable(),
  publishedAt: z.string().nullable(),
  hasUnpublishedChanges: z.boolean(),
  /** The safety check of exactly this working copy; null when none was asked for. */
  check: CatalogContentReviewSchema.nullable(),
  skills: z.array(AgentTemplateSkillSchema),
  /** Whether a definition ships with Nessie to go back to. */
  hasBuiltIn: z.boolean(),
  updatedAt: z.string().nullable(),
}).strict()
export type AgentTemplateDetail = z.infer<typeof AgentTemplateDetailSchema>

export const SaveAgentTemplateBodySchema = z.object({
  /** The revision this edit was made from; 0 for a template not stored here yet. */
  revision: z.number().int().nonnegative(),
  package: AgentPackageSchema,
}).strict()
export type SaveAgentTemplateBody = z.infer<typeof SaveAgentTemplateBodySchema>

export const AgentTemplateRevisionBodySchema = z.object({
  revision: z.number().int().positive(),
}).strict()
