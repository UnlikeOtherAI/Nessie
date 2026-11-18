import { z } from 'zod'

import { AgentContextStrategySchema } from './agent-context.js'
import { AgentModelTierSchema } from './agent-model-tiers.js'
import { AGENT_PACKAGE_SLUG as SLUG, AgentPackageKeySchema } from './agent-package-key.js'
import { PortableAgentSkillPolicySchema } from './agent-skills.js'
import { AGENT_STORE_GRANT_NEEDS, AgentStoreDocumentRoleSchema, AgentStoreGrantNeedSchema } from './agent-store.js'
import {
  AGENT_TODO_MAX_STEPS,
  AGENT_TODO_STEP_INSTRUCTIONS_MAX,
  AGENT_TODO_STEP_TITLE_MAX,
  AGENT_TODO_TEMPLATE_DESCRIPTION_MAX,
  AGENT_TODO_TEMPLATE_NAME_MAX,
} from './agent-todos.js'
import { PackagePathSchema } from './document-package.js'
import { AgentEffortSchema, AgentRunLimitsSchema } from './lifecycle.js'
import { NessieRecruitOfferedToSchema, type NessieRecruitSetupKind } from './nessie-recruits.js'
import { TeamInterfaceSchema } from './team-interface.js'
import { AgentAvatarBackgroundColorSchema } from './team-records.js'
import { ToolCategoryIdSchema } from './tool-categories.js'

/*
 * An agent package: one lead agent and the sub-agents it works with, as one
 * unit (docs/standards/agent-templates.md). It is what Nessie's own store
 * shelf and ready-made sub-agents are published from, what a platform
 * superuser edits, and what travels as a ZIP. A package carries what an agent
 * is and how it is set up: its instructions, settings, tools, documents and
 * checklists, and what to do once it is added. It never carries a person, a
 * team, a credential, a grant, a conversation or anything an agent gathered
 * while working. Skill files and pictures travel beside it in the ZIP
 * (`AgentPackageArchive`), never inside it.
 */

export const AGENT_PACKAGE_FORMAT = 1
/** The lead and everything below it. */
export const AGENT_PACKAGE_MAX_AGENTS = 12
/** Levels below the lead. A coordinator's own depth is added when it is used as a sub-agent. */
export const AGENT_PACKAGE_MAX_DEPTH = 2

/** One agent's name inside its package; also its folder in the ZIP. */
export const AgentPackageMemberIdSchema = z.string().min(1).max(30)
  .regex(SLUG, 'Use lower-case letters, digits and hyphens')
const SkillSlugSchema = z.string().min(1).max(120).regex(SLUG, 'Use a skill\'s slug')

/** `lowest`: the cheapest level the person adding it may choose. A named level is used only when they may choose it. */
export const AgentPackageLevelSchema = z.union([z.literal('lowest'), AgentModelTierSchema])
export type AgentPackageLevel = z.infer<typeof AgentPackageLevelSchema>

/** One agent's documents beside its two instruction texts. */
export const AGENT_PACKAGE_MAX_DOCUMENTS = 80
export const AGENT_PACKAGE_MAX_CHECKLISTS = 20
/** One document's text; the Agent Store's own limit for a text that is checked. */
export const AGENT_PACKAGE_DOCUMENT_MAX_CHARS = 64 * 1024
/** `INSTALL.md` and `IMPORT.md`. */
export const AGENT_PACKAGE_NOTE_MAX_CHARS = 50_000
/** Every text of a package together. */
export const AGENT_PACKAGE_TEXT_MAX_CHARS = 4 * 1024 * 1024

const UUID_SHAPED = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
/** A tool or an app by the name every installation knows it by. An id of one team's records never travels. */
const PortableNameSchema = z.string().min(1).max(200).refine((value) => !UUID_SHAPED.test(value),
  'An id of one team\'s records does not travel; name the tool or the app.')

/**
 * The agent's own settings, as its page holds them. Each is a wish: the team
 * it is added to keeps its own rules, and a setting it does not allow is left
 * at its default.
 */
export const AgentPackageSettingsSchema = z.object({
  effort: AgentEffortSchema.optional(),
  contextStrategy: AgentContextStrategySchema.optional(),
  /** Whether it keeps checklists. */
  todosEnabled: z.boolean().optional(),
  /** The voice it speaks in on a call. */
  voiceName: z.string().min(1).max(64).optional(),
  runLimits: AgentRunLimitsSchema.optional(),
  /** Credits one run may spend, as a decimal. */
  defaultRunCreditCap: z.string().regex(/^\d{1,14}(\.\d{1,6})?$/u, 'Use a number of credits').optional(),
}).strict()
export type AgentPackageSettings = z.infer<typeof AgentPackageSettingsSchema>

/**
 * The ordinary tools exactly as they were switched: `on` are the ones off by
 * default that it had on, `off` the ones on by default that it had off. A
 * tool that needs a person's explicit grant is never listed.
 */
export const AgentPackageToolsSchema = z.object({
  on: z.array(PortableNameSchema).max(400),
  off: z.array(PortableNameSchema).max(400),
}).strict()
export type AgentPackageTools = z.infer<typeof AgentPackageToolsSchema>

/** A connected app it used, by the app catalogue's key, and which of that app's tools. */
export const AgentPackageAppSchema = z.object({
  catalogueKey: PortableNameSchema,
  name: z.string().min(1).max(200),
  toolIds: z.array(PortableNameSchema).max(500),
}).strict()
export type AgentPackageApp = z.infer<typeof AgentPackageAppSchema>

export const AgentPackageDocumentSchema = z.object({
  /** Its folders and file name inside the agent's documents, ending `.md`. */
  path: PackagePathSchema.refine((path) => path.endsWith('.md'), 'A document\'s file name ends in .md'),
  title: z.string().trim().min(1).max(200),
  role: AgentStoreDocumentRoleSchema,
  body: z.string().max(AGENT_PACKAGE_DOCUMENT_MAX_CHARS),
}).strict()
export type AgentPackageDocument = z.infer<typeof AgentPackageDocumentSchema>

/** A checklist the agent works through: the steps of one of its to-do templates. */
export const AgentPackageChecklistSchema = z.object({
  name: z.string().trim().min(1).max(AGENT_TODO_TEMPLATE_NAME_MAX),
  description: z.string().trim().max(AGENT_TODO_TEMPLATE_DESCRIPTION_MAX).optional(),
  steps: z.array(z.object({
    title: z.string().trim().min(1).max(AGENT_TODO_STEP_TITLE_MAX),
    instructions: z.string().max(AGENT_TODO_STEP_INSTRUCTIONS_MAX),
  }).strict()).min(1).max(AGENT_TODO_MAX_STEPS),
}).strict()
export type AgentPackageChecklist = z.infer<typeof AgentPackageChecklistSchema>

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
  /** Thinking beside the level; absent is Standard. Used only where the level offers it. */
  thinking: z.enum(['quick', 'deep']).optional(),
  settings: AgentPackageSettingsSchema.optional(),
  /**
   * The tool categories it keeps; every other ordinary tool starts switched
   * off. Absent: the ordinary tools every new agent has. No package ever
   * grants a tool that needs a person's explicit grant.
   */
  toolCategories: z.array(ToolCategoryIdSchema).max(40).optional(),
  /** The ordinary tools exactly as switched, instead of `toolCategories`. */
  tools: AgentPackageToolsSchema.optional(),
  /** The connected apps it used. A team with the app connected gets these tools on; nothing is connected for it. */
  apps: z.array(AgentPackageAppSchema).max(100).optional(),
  /** What it held only by a person's grant: named in `INSTALL.md`, never granted by a package. */
  needs: z.array(AgentStoreGrantNeedSchema).max(AGENT_STORE_GRANT_NEEDS.length).optional(),
  /** The published skill it reads at the start of every task. */
  skill: SkillSlugSchema.optional(),
  /** The skills that hold that skill's pages, read on demand. */
  pageSkills: z.array(SkillSlugSchema).max(40).optional(),
  /** Its skills exactly as chosen, instead of `skill`: which it may use, and which it reads at every start. */
  skillPolicy: PortableAgentSkillPolicySchema.optional(),
  /** The colour behind its picture. */
  portraitBackground: AgentAvatarBackgroundColorSchema.optional(),
  /** The documents in its own Documents beside the two instruction texts. */
  documents: z.array(AgentPackageDocumentSchema).max(AGENT_PACKAGE_MAX_DOCUMENTS).optional(),
  checklists: z.array(AgentPackageChecklistSchema).max(AGENT_PACKAGE_MAX_CHECKLISTS).optional(),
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
   * `INSTALL.md`: what a person has to connect or supply before the agents
   * work as they did, such as an app, a mailbox or a key. For people.
   */
  install: z.string().trim().min(1).max(AGENT_PACKAGE_NOTE_MAX_CHARS).optional(),
  /**
   * `IMPORT.md`: what the lead does and talks through with the person who
   * added it, in their first conversation. Its schedules are set up from here.
   */
  afterImport: z.string().trim().min(1).max(AGENT_PACKAGE_NOTE_MAX_CHARS).optional(),
  /** The agent a person hires or adds; the others are reached through `team`. */
  lead: AgentPackageMemberIdSchema,
  agents: z.array(AgentPackageAgentSchema).min(1).max(AGENT_PACKAGE_MAX_AGENTS),
  team: z.array(AgentPackageLinkSchema).max(AGENT_PACKAGE_MAX_AGENTS * 3),
}).strict()

type Shape = z.infer<typeof AgentPackageShape>

/** Every text a package carries, counted together. */
export const agentPackageTextChars = (pkg: Shape): number => (pkg.install?.length ?? 0)
  + (pkg.afterImport?.length ?? 0)
  + pkg.agents.reduce((total, agent) => total + agent.instructions.length + agent.personality.length
    + (agent.documents ?? []).reduce((sum, document) => sum + document.body.length, 0)
    + (agent.checklists ?? []).reduce((sum, checklist) => sum + (checklist.description?.length ?? 0)
      + checklist.steps.reduce((steps, step) => steps + step.title.length + step.instructions.length, 0), 0), 0)

/** The first name that appears twice, whatever its case. */
const repeatedName = (values: readonly string[]): string | undefined => {
  const seen = new Set<string>()
  return values.find((value) => {
    const folded = value.trim().toLocaleLowerCase()
    if (seen.has(folded)) return true
    seen.add(folded)
    return false
  })
}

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
    if (agent.tools && agent.toolCategories) {
      problems.push(`"${agent.name}" lists its tools twice: as categories and one by one. Keep one.`)
    }
    if (agent.skillPolicy && agent.skill) {
      problems.push(`"${agent.name}" lists its skills twice: as one skill and as a full choice. Keep one.`)
    }
    const path = repeatedName((agent.documents ?? []).map((document) => document.path))
    if (path) problems.push(`"${agent.name}" has two documents at "${path}".`)
    const checklist = repeatedName((agent.checklists ?? []).map((item) => item.name))
    if (checklist) problems.push(`"${agent.name}" has two checklists named "${checklist}".`)
  }
  if (agentPackageTextChars(pkg) > AGENT_PACKAGE_TEXT_MAX_CHARS) {
    problems.push('The package holds more text than a package can: 4 MiB in all.')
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
  return problems
}

export const AgentPackageSchema = AgentPackageShape.superRefine((pkg, context) => {
  for (const message of agentPackageProblems(pkg)) context.addIssue({ code: z.ZodIssueCode.custom, message })
})
export type AgentPackage = z.infer<typeof AgentPackageSchema>

/** The lead of a valid package. */
export const agentPackageLead = (pkg: AgentPackage): AgentPackageAgent =>
  pkg.agents.find((agent) => agent.id === pkg.lead) as AgentPackageAgent
