import { createHash } from 'node:crypto'

import { normalizeObjectSchema } from '@modelcontextprotocol/sdk/server/zod-compat.js'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import { ENTITY_LINK_TYPES, OBJECT_KINDS } from '@nessie/schemas'
import { AgentAccessScope } from '@prisma/client'

import { McpScopeError } from '../src/mcp/scopes.js'
import { formatSkillLink, formatSkillThing, renderSkill } from '../src/mcp/skills/render.js'
import { SECTION_IDS, type SectionSkill } from '../src/mcp/skills/skill.js'
import type { McpToolDefinition } from '../src/mcp/tool-context.js'
import type { ToolSection } from '../src/mcp/tool-sections.js'

/**
 * The drift checks D2 to D11 of
 * docs/plans/2026-12-10-mcp-sections-and-skills/skills.md, as pure functions
 * over a skill and a registry. Each returns its problems, every one naming the
 * skill's file, so `mcp-skills.test.ts` can run them on the real registry and
 * on a fixture with one fault each.
 */

export type Registry = readonly ToolSection[]

export const LIMITS = {
  skill: 2_600, when: 110, title: 60, instructions: 3_000, workflowWithSchemas: 32_000,
  things: 8, links: 6, steps: 8, rules: 5, elsewhere: 3, workflowsPerSection: 3, skills: 40,
}

const SCOPES = new Set<string>(Object.values(AgentAccessScope))
const TOOL_NAME = /nessie_[A-Za-z0-9_]*[A-Za-z0-9]/g
const BACKTICKED = /`([^`]+)`/g

export const skillFile = (skill: SectionSkill) => 'api/src/mcp/skills/'
  + `${skill.standsInFor ? `${skill.id.replace('.', '-')}-placebo` : skill.id.replace('.', '-')}.ts`

export const allSkills = (registry: Registry) => registry.flatMap(section => [section.skill, ...section.workflows])

const toolsOf = (registry: Registry) => new Map(registry.flatMap(section => section.tools.map(tool =>
  [tool.name, { tool, section: section.id }] as const)))

const sectionOf = (registry: Registry, skill: SectionSkill) => registry.find(section => section.id === skill.section)

/** Every property name anywhere in a tool's input schema, nested ones included. */
export const parameterNames = (tool: Pick<McpToolDefinition, 'inputSchema'>): Set<string> => {
  const names = new Set<string>()
  const schema = normalizeObjectSchema(tool.inputSchema as never)
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(visit)
    const record = node as Record<string, unknown>
    if (record.properties && typeof record.properties === 'object') {
      for (const [key, value] of Object.entries(record.properties)) {
        names.add(key)
        visit(value)
      }
    }
    for (const key of ['items', 'anyOf', 'oneOf', 'allOf', 'additionalProperties', 'not']) visit(record[key])
  }
  if (schema) visit(toJsonSchemaCompat(schema, { strictUnions: true, pipeStrategy: 'input' }))
  return names
}

/** The skill's own text, line by line, with where each line came from. */
const textLines = (skill: SectionSkill) => [
  { field: 'when', text: skill.when },
  ...skill.things.map(entry => ({ field: 'things', text: formatSkillThing(entry) })),
  ...(skill.links ?? []).map(entry => ({ field: 'links', text: formatSkillLink(entry) })),
  ...(skill.steps ?? []).map(step => ({ field: 'steps', text: step.text })),
  ...skill.rules.map(text => ({ field: 'rules', text })),
  ...skill.elsewhere.map(entry => ({ field: 'elsewhere', text: entry.for })),
]

const namedTools = (text: string) => [...text.matchAll(TOOL_NAME)].map(match => match[0])
const backticked = (text: string) => [...text.matchAll(BACKTICKED)].map(match => match[1]!)
/** A things line is one or more `thing \`id\` ← tools` segments joined by ` · `. */
const thingSegments = (line: string) => line.split(' · ').map(segment => {
  const [subject, sources] = segment.split('←')
  return { subject: subject ?? '', sources: sources ?? '' }
})

/** D2: every tool named is a tool of the skill's section or of a section it sends the reader to. */
export const checkToolNames = (skill: SectionSkill, registry: Registry): string[] => {
  const allowed = new Set([skill.section, ...skill.elsewhere.map(entry => entry.section)])
  const tools = toolsOf(registry)
  return textLines(skill).flatMap(({ field, text }) => namedTools(text).flatMap(name => {
    const found = tools.get(name)
    return found && allowed.has(found.section) ? []
      : [`${skillFile(skill)} ${field}: ${name} is not a tool of ${skill.section} or of a section in elsewhere`]
  }))
}

/** D3: a backticked word is a scope, or a parameter of a tool named in its line, else of a tool in the section. */
export const checkBackticks = (skill: SectionSkill, registry: Registry): string[] => {
  const tools = toolsOf(registry)
  const sectionTools = sectionOf(registry, skill)?.tools ?? []
  const check = (field: string, text: string) => {
    const named = namedTools(text).flatMap(name => tools.get(name)?.tool ?? [])
    const candidates = named.length ? named : sectionTools
    return backticked(text).flatMap(word => SCOPES.has(word)
      || candidates.some(tool => parameterNames(tool).has(word)) ? []
      : [`${skillFile(skill)} ${field}: \`${word}\` is not a scope or a parameter of ${named.length
        ? named.map(tool => tool.name).join(', ') : `a ${skill.section} tool`}`])
  }
  return textLines(skill).flatMap(({ field, text }) => field === 'things'
    ? thingSegments(text).flatMap(({ sources }) => check(field, sources))
    : check(field, text))
}

/** D4: every thing names its id, the id is an input of the section, and at least one tool gives it. */
export const checkThings = (skill: SectionSkill, registry: Registry): string[] => {
  const sectionTools = sectionOf(registry, skill)?.tools ?? []
  return skill.things.flatMap(entry => {
    const line = formatSkillThing(entry)
    return thingSegments(line).flatMap(({ subject, sources }) => {
      const ids = backticked(subject)
      if (!ids.length || !namedTools(sources).length) {
        return [`${skillFile(skill)} things: "${line}" needs an id in backticks, then ← and the tools that give it`]
      }
      return ids.flatMap(id => sectionTools.some(tool => parameterNames(tool).has(id)) ? []
        : [`${skillFile(skill)} things: \`${id}\` is an input of no ${skill.section} tool`])
    })
  })
}

const ALL_SCOPES = Object.values(AgentAccessScope) as AgentAccessScope[]
const PROBE_TIMEOUT_MS = 500

const refusedScope = async (tool: McpToolDefinition, held: AgentAccessScope[], input: Record<string, unknown>) => {
  if (tool.requiredScope && !held.includes(tool.requiredScope)) return tool.requiredScope
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([tool.run({ scopes: held } as never, input),
      new Promise(resolve => { timer = setTimeout(resolve, PROBE_TIMEOUT_MS) })])
  } catch (error) {
    if (error instanceof McpScopeError) return error.required
  } finally {
    clearTimeout(timer)
  }
  return null
}

/** The argument shapes that can change a tool's scope: no input, and each value of a `mode` or `action`. */
const probeInputs = (tool: McpToolDefinition): Record<string, unknown>[] => {
  const shapes: Record<string, unknown>[] = [{}]
  for (const key of ['mode', 'action']) {
    const values = (tool.inputSchema[key] as { options?: unknown[]; _def?: { innerType?: { options?: unknown[] } } }
      | undefined)
    for (const value of values?.options ?? values?._def?.innerType?.options ?? []) {
      if (typeof value === 'string') shapes.push({ [key]: value })
    }
  }
  return shapes
}

/**
 * The scopes a tool asks for. For each argument shape: every scope its checks
 * refuse in turn from an empty credential, and every scope whose absence alone
 * is refused by name. The empty-credential refusal sees only the first.
 */
export const probeToolScopes = async (tool: McpToolDefinition): Promise<Set<AgentAccessScope>> => {
  const found = new Set<AgentAccessScope>()
  for (const input of probeInputs(tool)) {
    const held: AgentAccessScope[] = []
    for (let scope = await refusedScope(tool, held, input); scope && !held.includes(scope);
      scope = await refusedScope(tool, held, input)) {
      found.add(scope)
      held.push(scope)
    }
    for (const scope of ALL_SCOPES) {
      if (await refusedScope(tool, ALL_SCOPES.filter(candidate => candidate !== scope), input) === scope) {
        found.add(scope)
      }
    }
  }
  return found
}

export type ProbedScopes = { read: AgentAccessScope[]; change: AgentAccessScope[] }

/** What a section's read tools, and its writing and deleting tools, ask for. */
export const probeSectionScopes = async (section: ToolSection): Promise<ProbedScopes> => {
  const read = new Set<AgentAccessScope>()
  const change = new Set<AgentAccessScope>()
  await Promise.all(section.tools.map(async tool => {
    for (const scope of await probeToolScopes(tool)) (tool.effect === 'read' ? read : change).add(scope)
  }))
  return { read: [...read].sort(), change: [...change].sort() }
}

/**
 * D5, for a workflow skill: what the tools it names ask for, wherever they are
 * registered, each probed as a section's tools are.
 */
export const probeWorkflowScopes = async (skill: SectionSkill, registry: Registry): Promise<ProbedScopes> => {
  const tools = toolsOf(registry)
  const named = [...new Set(textLines(skill.standsInFor ?? skill).flatMap(({ text }) => namedTools(text)))]
  const read = new Set<AgentAccessScope>()
  const change = new Set<AgentAccessScope>()
  await Promise.all(named.flatMap(name => {
    const tool = tools.get(name)?.tool
    if (!tool) return []
    return [probeToolScopes(tool).then((asked) => {
      for (const scope of asked) (tool.effect === 'read' ? read : change).add(scope)
    })]
  }))
  return { read: [...read].sort(), change: [...change].sort() }
}

/** D5: the skill's scope line equals what its section's tools ask for. */
export const checkScopes = (skill: SectionSkill, probed: ProbedScopes): string[] => {
  const declared = { read: [...skill.scopes.read].sort(), change: [...skill.scopes.change].sort() }
  return (['read', 'change'] as const).flatMap(kind => declared[kind].join() === probed[kind].join() ? []
    : [`${skillFile(skill)} scopes.${kind}: declares [${declared[kind].join(', ')}], the tools ask for `
      + `[${probed[kind].join(', ')}]`])
}

/** D6: a step that is the person's names no tool that writes or deletes. */
export const checkPersonSteps = (skill: SectionSkill, registry: Registry): string[] => {
  const tools = toolsOf(registry)
  return (skill.steps ?? []).filter(step => step.by === 'person').flatMap(step => namedTools(step.text)
    .filter(name => tools.get(name) && tools.get(name)!.tool.effect !== 'read')
    .map(name => `${skillFile(skill)} steps: the person’s step names ${name}, which changes data`))
}

/** D7: ids, sections and elsewhere resolve; ids are unique; a workflow id starts with its section. */
export const checkIdentity = (registry: Registry): string[] => {
  const problems: string[] = []
  const seen = new Set<string>()
  const registered = new Set(registry.map(section => section.id))
  for (const section of registry) {
    for (const [index, skill] of [section.skill, ...section.workflows].entries()) {
      const file = skillFile(skill)
      if (skill.section !== section.id) problems.push(`${file}: section is ${skill.section}, registered in ${section.id}`)
      if (index === 0 && skill.id !== section.id) problems.push(`${file}: a section skill's id is its section id`)
      if (index > 0 && !skill.id.startsWith(`${section.id}.`)) {
        problems.push(`${file}: a workflow skill's id starts with ${section.id}.`)
      }
      if (seen.has(skill.id)) problems.push(`${file}: the id ${skill.id} is used twice`)
      seen.add(skill.id)
      for (const { section: target } of skill.elsewhere) {
        const known = (SECTION_IDS as readonly string[]).includes(target) && registered.has(target)
        if (!known || target === skill.section) {
          problems.push(`${file} elsewhere: ${target} is not another registered section`)
        }
      }
    }
  }
  return problems
}

/** D8: sizes and counts. The instructions and a workflow with its schemas are measured by the test. */
export const checkSizes = (registry: Registry): string[] => {
  const problems: string[] = []
  const skills = allSkills(registry)
  if (skills.length > LIMITS.skills) problems.push(`api/src/mcp/skills: ${skills.length} skills, over ${LIMITS.skills}`)
  for (const section of registry) {
    if (section.workflows.length > LIMITS.workflowsPerSection) {
      problems.push(`${skillFile(section.skill)}: more than ${LIMITS.workflowsPerSection} workflow skills`)
    }
  }
  for (const skill of skills) {
    const file = skillFile(skill)
    const rendered = renderSkill(skill, registry).length
    if (rendered > LIMITS.skill) problems.push(`${file}: renders to ${rendered} characters, over ${LIMITS.skill}`)
    if (skill.when.length > LIMITS.when) problems.push(`${file}: when is ${skill.when.length} characters`)
    if (skill.title.length > LIMITS.title) problems.push(`${file}: title is ${skill.title.length} characters`)
    for (const [field, items] of [['things', skill.things], ['links', skill.links ?? []],
      ['steps', skill.steps ?? []], ['rules', skill.rules], ['elsewhere', skill.elsewhere]] as const) {
      if (items.length > LIMITS[field]) problems.push(`${file}: ${items.length} ${field}, over ${LIMITS[field]}`)
    }
  }
  return problems
}

/** What a skill describes, hashed: a section skill's section tool names; a workflow's named tools in full. */
export const toolSetHash = (skill: SectionSkill, registry: Registry): string => {
  const section = sectionOf(registry, skill)
  const tools = toolsOf(registry)
  const described = skill.id === skill.section
    ? (section?.tools ?? []).map(tool => tool.name)
    : [...new Set(textLines(skill.standsInFor ?? skill).flatMap(({ text }) => namedTools(text)))].flatMap(name => {
      const tool = tools.get(name)?.tool
      return tool ? [`${name} ${tool.effect} ${[...parameterNames(tool)].sort().join(',')}`] : []
    })
  return createHash('sha256').update([...described].sort().join('\n')).digest('hex').slice(0, 16)
}

/** D9: the tools a skill describes are the ones it was last read against. */
export const checkToolSetHash = (skill: SectionSkill, registry: Registry): string[] => {
  const hash = toolSetHash(skill, registry)
  return hash === skill.toolSetHash ? []
    : [`${skillFile(skill)}: the tools it describes changed. Re-read this skill against them, then set `
      + `toolSetHash: '${hash}'`]
}

/** D10: no counts of tools, sections or skills, no "you can", no address. */
export const checkWording = (skill: SectionSkill): string[] => textLines(skill).flatMap(({ field, text }) => [
  ...(/\b\d+\s+(tool|section|skill)s?\b/i.test(text) ? [`${skillFile(skill)} ${field}: counts tools, sections or skills`] : []),
  ...(/\byou can\b/i.test(text) ? [`${skillFile(skill)} ${field}: says "you can"`] : []),
  ...(/https?:\/\/|www\./i.test(text) ? [`${skillFile(skill)} ${field}: carries an address`] : []),
])

const VALID_OBJECT_KINDS = new Set<string>(OBJECT_KINDS)

/** D12: typed `thing.kind` is an `ObjectKind` and generated links name declared `EntityLinkType`s. */
export const checkOntologyBindings = (skill: SectionSkill): string[] => {
  const file = skillFile(skill)
  const problems: string[] = []
  for (const entry of skill.things) {
    if (typeof entry === 'string') continue
    if (!VALID_OBJECT_KINDS.has(entry.kind)) {
      problems.push(`${file} things: ${entry.kind} is not an ObjectKind`)
    }
  }
  for (const entry of skill.links ?? []) {
    if (typeof entry === 'string') continue
    const match = ENTITY_LINK_TYPES.some(declared =>
      declared.id === entry.link.id
      && declared.from === entry.link.from
      && declared.to === entry.link.to
      && declared.source === entry.link.source
      && declared.inverse.id === entry.link.inverse.id)
    if (!match) {
      problems.push(`${file} links: ${entry.link.id} is not a declared EntityLinkType`)
    }
  }
  return problems
}
