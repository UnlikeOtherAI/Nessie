import assert from 'node:assert/strict'
import test from 'node:test'

import { ticketContextPlacebo } from '../src/mcp/skills/projects-ticket-context-placebo.js'
import { ticketContextSkill } from '../src/mcp/skills/projects-ticket-context.js'
import { renderSkill } from '../src/mcp/skills/render.js'
import {
  SKILL_EVAL_ARM_HEADER, SKILL_EVAL_SETTING, pilotWorkflows, skillEvalArmOf, skillEvalEnabled, type SkillEvalArm,
} from '../src/mcp/skill-eval.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'
import {
  allSkills, checkBackticks, checkIdentity, checkPersonSteps, checkSizes, checkThings, checkToolNames,
  checkToolSetHash, checkWording, LIMITS,
} from './mcp-skill-checks.js'
import { connectFullRegistry, fullCatalogServices, fullCodingSessions, fullRegistrySections } from './mcp-full-registry-fixture.js'

// The evaluation arms of the `projects.ticket-context` pilot
// (docs/plans/2026-12-10-mcp-sections-and-skills/evals.md, "Arms" and SK-S5):
// A1 lists no workflow skill, A2 is the real one, which is also what no arm
// gives, and A3 is its length-matched placebo behind the same call.
// `mcp-skill-eval-route.test.ts` holds the switch and the header at the endpoint.

const PILOT = 'projects.ticket-context'
const ARMS: readonly SkillEvalArm[] = ['a1', 'a2', 'a3']

type SkillAnswer = { skill: string; tools: { name: string; inputSchema: unknown }[] }
type Listed = { id: string; skills: { id: string }[] }

/** Everything a connection can read before it runs a tool, in one arm. */
const discovery = async (arm?: SkillEvalArm) => {
  const mcp = await connectFullRegistry({ skillEvalArm: arm })
  try {
    const list = await mcp.call('nessie_tool_section_list')
    const section = await mcp.call('nessie_tool_section_get', { section: 'projects' })
    const pilot = await mcp.call('nessie_skill_get', { skill: PILOT })
    const skills: Record<string, string> = {}
    for (const id of [...fullRegistrySections().map(section => section.id), PILOT]) {
      const read = await mcp.call('nessie_skill_get', { skill: id })
      skills[id] = read.isError ? `refused: ${read.payload.code}` : (read.payload as SkillAnswer).skill
    }
    return {
      instructions: mcp.client.getInstructions() ?? '',
      tools: JSON.stringify(await mcp.client.listTools()),
      list, section, pilot, skills,
    }
  } finally {
    await mcp.close()
  }
}

test('with no arm, which is every deployment: the real skill is listed and served, and the placebo is unreachable', async () => {
  const sections = fullRegistrySections()
  const projects = sections.find(section => section.id === 'projects')!
  assert.deepEqual(projects.workflows, [ticketContextSkill], 'projects carries the pilot workflow and nothing else')
  assert.ok(allSkills(sections).every(skill => skill.standsInFor === undefined), 'no registered skill stands in for another')
  assert.deepEqual(pilotWorkflows(), [ticketContextSkill])
  assert.deepEqual(pilotWorkflows('a2'), [ticketContextSkill])

  const read = await discovery()
  assert.equal((read.list.payload as { sections: Listed[] }).sections.find(section => section.id === 'projects')!.skills
    .map(({ id }) => id).join(), PILOT)
  assert.equal((read.pilot.payload as SkillAnswer).skill, renderSkill(ticketContextSkill, sections))
  // Not under any name a client could guess for it.
  const mcp = await connectFullRegistry()
  try {
    for (const id of ['projects.ticket-context-placebo', 'projects.placebo', 'projects.ticket-context.placebo', 'a3']) {
      assert.equal((await mcp.call('nessie_skill_get', { skill: id })).payload.code, 'MCP_SKILL_NOT_FOUND', id)
    }
  } finally {
    await mcp.close()
  }
  // And no answer carries a line of it.
  const written = [...ticketContextPlacebo.links!, ...ticketContextPlacebo.steps!.map(step => step.text),
    ...ticketContextPlacebo.rules]
  for (const answer of [read.list.text, read.section.text, ...Object.values(read.skills)]) {
    for (const line of written) assert.ok(!answer.includes(line.slice(0, 40)), 'a production answer carries placebo text')
  }
})

test('the switch is for a local install only, and the header is read only behind it', () => {
  const set = { [SKILL_EVAL_SETTING]: '1' }
  assert.equal(skillEvalEnabled('local', {}), false)
  assert.equal(skillEvalEnabled('local', { [SKILL_EVAL_SETTING]: 'false' }), false)
  assert.equal(skillEvalEnabled('local', set), true)
  for (const mode of ['hosted', 'selfHosted'] as const) {
    assert.equal(skillEvalEnabled(mode, {}), false, `${mode} without the setting starts`)
    assert.throws(() => skillEvalEnabled(mode, set), new RegExp(`${SKILL_EVAL_SETTING} is not allowed in ${mode} mode`))
  }
  assert.equal(SKILL_EVAL_ARM_HEADER, 'x-nessie-skill-eval-arm')
  assert.equal(skillEvalArmOf(undefined), 'a2', 'a request that names no arm gets the real skill')
  for (const arm of ARMS) assert.equal(skillEvalArmOf(arm), arm)
  assert.equal(skillEvalArmOf('a4'), 'invalid')
  assert.equal(skillEvalArmOf(['a1', 'a3']), 'invalid')
})

test('the arms differ only in the pilot skill: same tools, same instructions, and in A3 the same schemas', async () => {
  const sections = fullRegistrySections()
  const [production, a1, a2, a3] = await Promise.all(([undefined, ...ARMS] as const).map(arm => discovery(arm)))
  for (const arm of [a1, a2, a3]) {
    assert.equal(arm.tools, production.tools, 'tools/list is the same in every arm')
    assert.equal(arm.instructions, production.instructions, 'the instructions are the same in every arm')
  }
  // A1 hides the workflow skill, and moves nothing else.
  const withoutPilot = (read: typeof production) => JSON.stringify({
    ...read.list.payload, sections: (read.list.payload as { sections: Listed[] }).sections.map(section =>
      section.id === 'projects' ? { ...section, skills: [] } : section) })
  assert.equal(withoutPilot(a1), withoutPilot(production))
  assert.deepEqual((a1.section.payload as { workflows: unknown[] }).workflows, [])
  assert.equal(a1.pilot.payload.code, 'MCP_SKILL_NOT_FOUND')
  // A2 is production, byte for byte.
  assert.equal(a2.list.text, production.list.text)
  assert.equal(a2.section.text, production.section.text)
  assert.equal(a2.pilot.text, production.pilot.text)
  // A3 keeps the listing and the schemas, and changes the text alone.
  assert.equal(a3.list.text, production.list.text, 'the placebo is listed under the real skill’s name')
  assert.equal(a3.section.text, production.section.text)
  const real = a2.pilot.payload as SkillAnswer
  const placebo = a3.pilot.payload as SkillAnswer
  assert.notEqual(placebo.skill, real.skill)
  assert.equal(placebo.skill.length, real.skill.length, 'the placebo is the same rendered length')
  assert.deepEqual(placebo.tools, real.tools, 'the placebo answers with the real skill’s tool schemas')
  assert.ok(real.tools.some(tool => tool.name === 'nessie_task_search' && tool.inputSchema), 'those are the skill’s tools')
  assert.ok(a3.pilot.text.length <= LIMITS.workflowWithSchemas, 'the workflow with its schemas is within its ceiling')
  assert.equal(placebo.skill, renderSkill(ticketContextPlacebo, sections))
})

test('the placebo is the real skill’s shape at its length, and says nothing a model could use', () => {
  const sections = fullRegistrySections()
  const real = renderSkill(ticketContextSkill, sections)
  assert.equal(renderSkill(ticketContextPlacebo, sections).length, real.length,
    'the placebo renders to exactly the real skill’s number of characters')
  for (const field of ['id', 'section', 'title', 'when', 'scopes', 'toolSetHash'] as const) {
    assert.deepEqual(ticketContextPlacebo[field], ticketContextSkill[field], `${field} is the real skill’s`)
  }
  assert.equal(ticketContextPlacebo.standsInFor, ticketContextSkill)
  assert.deepEqual(ticketContextPlacebo.steps!.map(step => step.by), ticketContextSkill.steps!.map(step => step.by))
  const written = [...ticketContextPlacebo.links!, ...ticketContextPlacebo.steps!.map(step => step.text),
    ...ticketContextPlacebo.rules]
  const workflow = new RegExp(`\\b(${['ticket', 'comment', 'file', 'document', 'link', 'linked', 'attach\\w*', 'epic',
    'checklist', 'assignee', 'search', 'scope', 'cursor', 'tool', 'runner'].join('|')})\\b`, 'i')
  for (const line of written) {
    assert.doesNotMatch(line, /nessie_/, `names a tool: ${line}`)
    assert.doesNotMatch(line, /`/, `carries a backtick: ${line}`)
    assert.doesNotMatch(line, workflow, `speaks about the workflow: ${line}`)
    assert.doesNotMatch(line, /\b(you|your|must|should|do not|don’t)\b/i, `addresses or directs the reader: ${line}`)
  }
})

test('every drift check passes on each arm’s registry', () => {
  for (const arm of ARMS) {
    const registry = nessieMcpToolSections(fullCodingSessions, fullCatalogServices, { tables: true, skillEvalArm: arm })
    const skills = allSkills(registry)
    assert.deepEqual(skills.flatMap(skill => checkToolNames(skill, registry)), [], `${arm}: D2`)
    assert.deepEqual(skills.flatMap(skill => checkBackticks(skill, registry)), [], `${arm}: D3`)
    assert.deepEqual(skills.flatMap(skill => checkThings(skill, registry)), [], `${arm}: D4`)
    assert.deepEqual(skills.flatMap(skill => checkPersonSteps(skill, registry)), [], `${arm}: D6`)
    assert.deepEqual(checkIdentity(registry), [], `${arm}: D7`)
    assert.deepEqual(checkSizes(registry), [], `${arm}: D8`)
    assert.deepEqual(skills.flatMap(skill => checkToolSetHash(skill, registry)), [], `${arm}: D9`)
    assert.deepEqual(skills.flatMap(skill => checkWording(skill)), [], `${arm}: D10`)
  }
})
