import { AGENT_PACKAGE_FORMAT, AgentPackageSchema, type AgentPackage } from '@nessie/schemas'

import { NESSIE_RECRUITS, type NessieRecruit } from '../recruits/registry.js'
import { SUB_AGENT_TEMPLATES, type SubAgentTemplate } from '../sub-agent-templates/registry.js'

/*
 * The packages that ship with Nessie (docs/standards/agent-templates.md →
 * "Built-in templates"): every recruit and every ready-made sub-agent defined
 * in code, in the one shape a template has. A team is offered a built-in from
 * here until a platform superuser publishes a version of it, and again once
 * that version is discarded.
 */

/** The shelf sentence of a built-in whose store text the app translates itself. */
const SHELF_SUMMARIES: Readonly<Record<string, string>> = {
  'sales-director': 'Finds work for the business and helps win it. Works from a project\'s conversation and your '
    + 'Clients channels.',
  researcher: 'Looks things up on the web and reports back to the agent that asked, on the cheapest model level '
    + 'you may choose.',
}

const fromRecruit = (recruit: NessieRecruit): AgentPackage => ({
  agents: [{
    id: recruit.key,
    instructions: recruit.instructions,
    name: recruit.name,
    ...(recruit.pageSkillSlugs.length > 0 ? { pageSkills: [...recruit.pageSkillSlugs] } : {}),
    personality: recruit.personality,
    role: recruit.role,
    skill: recruit.skillSlug,
    ...(recruit.toolCategories ? { toolCategories: [...recruit.toolCategories] } : {}),
  }],
  format: AGENT_PACKAGE_FORMAT,
  interface: recruit.interface,
  key: recruit.key,
  lead: recruit.key,
  minimumAge: recruit.minimumAge,
  offeredTo: recruit.offeredTo,
  placement: 'store',
  ...(recruit.setupSteps.length > 0 ? { setupSteps: [...recruit.setupSteps] } : {}),
  ...(recruit.membersMayStartChat ? { membersMayStartChat: true } : {}),
  summary: SHELF_SUMMARIES[recruit.key] ?? recruit.role,
  team: [],
})

const fromSubAgentTemplate = (template: SubAgentTemplate): AgentPackage => ({
  agents: [{
    id: template.key,
    instructions: template.instructions,
    level: 'lowest',
    name: template.name,
    personality: template.personality,
    role: template.role,
    toolCategories: [...template.toolCategories],
  }],
  format: AGENT_PACKAGE_FORMAT,
  interface: 'work',
  key: template.key,
  lead: template.key,
  minimumAge: null,
  offeredTo: 'everyone',
  placement: 'sub_agent',
  purpose: template.purpose,
  summary: SHELF_SUMMARIES[template.key] ?? template.role,
  team: [],
})

let cached: readonly AgentPackage[] | null = null

/** Every built-in, parsed once: a definition in code that is not a valid package fails here, at first use. */
export const builtInAgentPackages = (): readonly AgentPackage[] => {
  cached ??= [
    ...NESSIE_RECRUITS.map(fromRecruit),
    ...SUB_AGENT_TEMPLATES.map(fromSubAgentTemplate),
  ].map((pkg) => AgentPackageSchema.parse(pkg))
  return cached
}

export const findBuiltInAgentPackage = (key: string): AgentPackage | null =>
  builtInAgentPackages().find((pkg) => pkg.key === key) ?? null
