import assert from 'node:assert/strict'
import test from 'node:test'

import { z } from 'zod'

import { requireScope } from '../src/mcp/scopes.js'
import { renderSkill } from '../src/mcp/skills/render.js'
import type { SectionSkill } from '../src/mcp/skills/skill.js'
import type { McpToolDefinition } from '../src/mcp/tool-context.js'
import type { ToolSection } from '../src/mcp/tool-sections.js'
import {
  allSkills, checkBackticks, checkIdentity, checkOntologyBindings, checkPersonSteps, checkScopes, checkSizes,
  checkThings, checkToolNames, checkToolSetHash, checkWording, LIMITS, probeSectionScopes, probeWorkflowScopes,
  type Registry,
} from './mcp-skill-checks.js'
import { connectFullRegistry, fullRegistrySections } from './mcp-full-registry-fixture.js'

// The drift checks of docs/plans/2026-12-10-mcp-sections-and-skills/skills.md.
// D1 is the type: ToolSection.skill is required, so a section without one does
// not compile. Each other check runs on the whole registry and, below, on a
// fixture with exactly the fault it exists to catch.

const registry = fullRegistrySections()
const skills = allSkills(registry)
const section = (id: string, from: Registry = registry) => from.find(entry => entry.id === id)!
const withSection = (id: string, change: (entry: ToolSection) => ToolSection, from: Registry = registry) =>
  from.map(entry => entry.id === id ? change(entry) : entry)
const withSkill = (id: string, change: Partial<SectionSkill>) =>
  withSection(id, entry => ({ ...entry, skill: { ...entry.skill, ...change } }))

test('D1: every section carries its own skill', () => {
  for (const entry of registry) {
    assert.equal(entry.skill.section, entry.id, `${entry.id} carries the ${entry.skill.section} skill`)
    assert.ok(Array.isArray(entry.workflows))
  }
})

test('D2: every tool a skill names is in its section or a section it points to', () => {
  assert.deepEqual(skills.flatMap(skill => checkToolNames(skill, registry)), [])
  const renamed = withSection('projects', entry => ({ ...entry, tools: entry.tools.map(tool =>
    tool.name === 'nessie_project_list' ? { ...tool, name: 'nessie_project_index' } : tool) }))
  assert.match(checkToolNames(section('projects', renamed).skill, renamed).join('\n'),
    /api\/src\/mcp\/skills\/projects\.ts things: nessie_project_list is not a tool/)
})

test('D3: every backticked word is a scope or a parameter of the tools its line names', () => {
  assert.deepEqual(skills.flatMap(skill => checkBackticks(skill, registry)), [])
  const dropped = withSection('projects', entry => ({ ...entry, tools: entry.tools.map(tool => {
    if (tool.name !== 'nessie_task_search') return tool
    const inputSchema = { ...tool.inputSchema }
    delete inputSchema.isEpic
    return { ...tool, inputSchema }
  }) }))
  assert.match(checkBackticks(section('projects', dropped).skill, dropped).join('\n'),
    /projects\.ts things: `isEpic` is not a scope or a parameter of nessie_task_search/)
})

test('D4: every thing names its id, an input of the section, and the tools that give it', () => {
  assert.deepEqual(skills.flatMap(skill => checkThings(skill, registry)), [])
  const sourceless = withSkill('projects', { things: ['project `projectId` ←'] })
  assert.match(checkThings(section('projects', sourceless).skill, sourceless).join('\n'),
    /projects\.ts things: "project `projectId` ←" needs an id/)
  const foreign = withSkill('projects', { things: ['mailbox `mailboxId` ← nessie_project_list'] })
  assert.match(checkThings(section('projects', foreign).skill, foreign).join('\n'),
    /`mailboxId` is an input of no projects tool/)
})

test('D5: each skill declares exactly the scopes the tools it describes ask for', async () => {
  const probed = await Promise.all(registry.map(async entry =>
    checkScopes(entry.skill, await probeSectionScopes(entry))))
  assert.deepEqual(probed.flat(), [])

  // One fixture tool whose scope changed, and one argument shape with a second scope.
  const changed = (tool: McpToolDefinition): McpToolDefinition => tool.name !== 'nessie_project_list' ? tool : {
    ...tool, run: async context => { requireScope(context.scopes, 'documents_read'); return {} },
  }
  const shaped = (tool: McpToolDefinition): McpToolDefinition => tool.name !== 'nessie_task_create' ? tool : {
    ...tool, inputSchema: { ...tool.inputSchema, mode: z.enum(['plain', 'billed']).optional() },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      if (input.mode === 'billed') requireScope(context.scopes, 'finance_write')
      return {}
    },
  }
  const projects = section('projects')
  const faulty = { ...projects, tools: projects.tools.map(changed).map(shaped) }
  const problems = checkScopes(projects.skill, await probeSectionScopes(faulty)).join('\n')
  assert.match(problems,
    /projects\.ts scopes\.read: declares \[boards_read\], the tools ask for \[boards_read, documents_read\]/)
  assert.match(problems, /scopes\.change: .*finance_write/)

  // A workflow skill declares what the tools it names ask for, in whichever section they are.
  const workflows = registry.flatMap(section => section.workflows)
  const declared = await Promise.all(workflows.map(async skill =>
    checkScopes(skill, await probeWorkflowScopes(skill, registry))))
  assert.deepEqual(declared.flat(), [])
  const pilot = section('projects').workflows[0]!
  const narrow = { ...pilot, scopes: { read: ['boards_read'], change: ['boards_write'] } }
  assert.match(
    checkScopes(narrow, await probeWorkflowScopes(pilot, registry)).join('\n'),
    /projects-ticket-context\.ts scopes\.read: declares \[boards_read\], .*\[boards_read, documents_read\]/,
  )
})

test('D6: a step that is the person’s names no tool that changes data', () => {
  assert.deepEqual(skills.flatMap(skill => checkPersonSteps(skill, registry)), [])
  const sending = withSkill('projects', { steps: [{ by: 'person', text: 'Create it with nessie_task_create.' }] })
  assert.match(checkPersonSteps(section('projects', sending).skill, sending).join('\n'),
    /projects\.ts steps: the person’s step names nessie_task_create/)
})

test('D7: ids, sections and elsewhere resolve, and ids are unique', () => {
  assert.deepEqual(checkIdentity(registry), [])
  assert.match(checkIdentity(registry.filter(entry => entry.id !== 'documents')).join('\n'),
    /projects\.ts elsewhere: documents is not another registered section/)
  const misplaced = withSkill('calendar', { section: 'projects' })
  assert.match(checkIdentity(misplaced).join('\n'), /calendar\.ts: section is projects, registered in calendar/)
})

test('D8: skills, catalogue lines and instructions stay within their sizes', async () => {
  assert.deepEqual(checkSizes(registry), [])
  const oversizedSkills: string[] = []
  for (const teams of [1, 2]) {
    const mcp = await connectFullRegistry({ teams })
    try {
      const instructions = mcp.client.getInstructions() ?? ''
      assert.ok(instructions.length <= LIMITS.instructions, `instructions are ${instructions.length} characters`)
      // The limit is the workflow skill's; a section skill read the same way stays within it too.
      for (const skill of skills) {
        const read = await mcp.call('nessie_skill_get', { skill: skill.id })
        assert.equal(read.isError, false)
        if (read.text.length > LIMITS.workflowWithSchemas) {
          oversizedSkills.push(`${skill.id} with its schemas is ${read.text.length} characters with ${teams} team(s)`)
        }
      }
    } finally {
      await mcp.close()
    }
  }
  assert.deepEqual(oversizedSkills, [])
  const long = withSkill('projects', { rules: [...section('projects').skill.rules.slice(0, 4), 'A paragraph. '.repeat(200)] })
  assert.match(checkSizes(long).join('\n'), /projects\.ts: renders to \d+ characters, over 2600/)
  const wordy = withSkill('team', { when: 'x'.repeat(111) })
  assert.match(checkSizes(wordy).join('\n'), /team\.ts: when is 111 characters/)
})

test('D9: a skill is re-read when the tools it describes change', () => {
  assert.deepEqual(skills.flatMap(skill => checkToolSetHash(skill, registry)), [])
  const grown = withSection('projects', entry => ({ ...entry, tools: [...entry.tools,
    { ...entry.tools[0]!, name: 'nessie_project_archive', title: 'Archive a project', effect: 'write' }] }))
  const problem = checkToolSetHash(section('projects', grown).skill, grown).join('\n')
  assert.match(problem, /projects\.ts: the tools it describes changed\. Re-read this skill against them/)
  assert.match(problem, /set toolSetHash: '[0-9a-f]{16}'/)
})

test('D10: no counts of tools, no "you can", no addresses', () => {
  assert.deepEqual(skills.flatMap(checkWording), [])
  const counted = { ...section('projects').skill, rules: ['Projects has 28 tools.', 'You can read any board.',
    'See https://nessie.works/docs.'] }
  assert.deepEqual(checkWording(counted).map(problem => problem.split(': ')[1]),
    ['counts tools, sections or skills', 'says "you can"', 'carries an address'])
})

test('D11: rendering is pure: the registry in, the same bytes out, and no connection to pass', () => {
  assert.equal(renderSkill.length, 2, 'renderSkill takes a skill and the registry, nothing else')
  const again = fullRegistrySections()
  for (const skill of skills) {
    const bytes = renderSkill(skill, registry)
    assert.equal(renderSkill(skill, registry), bytes)
    assert.equal(renderSkill(skill, again), bytes, `${skill.id} renders the same from a second registry`)
  }
})

test('D12: typed skill things use ObjectKind and generated links use declared EntityLinkTypes', () => {
  assert.deepEqual(skills.flatMap(checkOntologyBindings), [])
  const badKind = {
    ...section('projects').skill,
    things: [{ kind: 'not_a_kind' as never, text: '`taskId` ← nessie_task_search' }],
  }
  assert.match(checkOntologyBindings(badKind).join('\n'), /projects\.ts things: not_a_kind is not an ObjectKind/)
  const badLink = {
    ...section('projects').skill,
    links: [{
      link: {
        id: 'ticket.phantoms', labelKey: 'groups.ticket.phantoms', source: 'join' as const,
        from: 'ticket' as const, to: 'document' as const,
        inverse: { id: 'document.phantoms', labelKey: 'groups.document.phantoms' },
      },
    }],
  }
  assert.match(
    checkOntologyBindings(badLink).join('\n'),
    /projects\.ts links: ticket\.phantoms is not a declared EntityLinkType/,
  )
})

test('spreadsheets skill does not advertise unsupported merge actions', () => {
  const sheets = section('spreadsheets')
  const rendered = renderSkill(sheets.skill, registry)
  assert.doesNotMatch(rendered, /\bmerge\b/i)
  assert.doesNotMatch(rendered, /\bunmerge\b/i)
})
