import assert from 'node:assert/strict'
import test from 'node:test'

import { noteLargeResult } from '../src/mcp/server.js'
import { renderSkill } from '../src/mcp/skills/render.js'
import { connectFullRegistry, fullRegistrySections } from './mcp-full-registry-fixture.js'

// MC-S1 and MC-S2 of docs/plans/2026-12-10-mcp-sections-and-skills/evals.md.
// Discovery once returned every tool of every section (81,056 characters) and
// a section's every schema (171,778 for Clients · People and CRM). These
// ceilings fail if either dump comes back, measured on the whole registry.
const CEILINGS = { sectionList: 16_000, sectionGet: 12_000, instructions: 3_000 }

test('MC-S1: discovery answers stay under their ceilings on the full registry', async (t) => {
  const sections = fullRegistrySections()
  const toolNames = sections.flatMap(section => section.tools.map(tool => tool.name))
  t.diagnostic(`Full paired registry has ${toolNames.length} section tools`)
  for (const teams of [1, 2]) {
    const mcp = await connectFullRegistry({ teams, scopes: ['boards_read'] })
    try {
      const instructions = mcp.client.getInstructions() ?? ''
      t.diagnostic(`Handshake with ${teams} team(s): ${instructions.length} characters`)
      assert.ok(instructions.length <= CEILINGS.instructions,
        `instructions are ${instructions.length} characters with ${teams} team(s)`)
      for (const { id } of sections) assert.ok(instructions.includes(id), `the instructions name ${id}`)

      const advertised = (await mcp.client.listTools()).tools.map(tool => tool.name)
      assert.deepEqual(toolNames.filter(name => advertised.includes(name)), [],
        'Section tools must be discovered on demand, never advertised in tools/list')

      const list = await mcp.call('nessie_tool_section_list')
      assert.equal(list.isError, false)
      t.diagnostic(`Section list with ${teams} team(s): ${list.text.length} characters`)
      assert.ok(list.text.length <= CEILINGS.sectionList, `the section list is ${list.text.length} characters`)
      const domains = list.payload.domains as { id: string; sections: string[] }[]
      assert.ok(domains.length >= 10, 'domains index is returned')
      const listed = list.payload.sections as { id: string; domain: string; when: string; missingScopes: string[] }[]
      assert.deepEqual(listed.map(({ id }) => id), sections.map(({ id }) => id))
      assert.deepEqual(listed.map(({ when }) => when), sections.map(({ skill }) => skill.when))
      assert.deepEqual(listed[0]!.missingScopes, ['boards_write', 'documents_read'], 'boards_read is held')
      const named = toolNames.filter(name => list.text.includes(`"${name}"`))
      assert.deepEqual(named, [], 'the section list names no tools')

      const financeOnly = await mcp.call('nessie_tool_section_list', { domain: 'finance' })
      assert.equal(financeOnly.isError, false)
      assert.deepEqual(
        (financeOnly.payload.sections as { id: string }[]).map(({ id }) => id),
        ['finance-cash', 'finance-billing', 'finance-payables', 'finance-ledger', 'finance-reports'],
      )

      const searched = await mcp.call('nessie_tool_section_list', { query: 'invoice pdf' })
      assert.equal(searched.isError, false)
      assert.ok(!searched.text.includes('inputSchema'), 'query search returns no schemas')
      assert.ok((searched.payload.tools as { name: string }[]).some(({ name }) => name === 'nessie_finance_document_pdf_prepare'))

      let largest = 0
      for (const section of sections) {
        const got = await mcp.call('nessie_tool_section_get', { section: section.id })
        assert.equal(got.isError, false)
        largest = Math.max(largest, got.text.length)
        assert.ok(got.text.length <= CEILINGS.sectionGet,
          `nessie_tool_section_get ${section.id} is ${got.text.length} characters`)
        assert.ok(!got.text.includes('inputSchema'), `${section.id} returns no schemas`)
        assert.equal(got.payload.skill, renderSkill(section.skill, sections), `${section.id} returns its skill`)
        assert.deepEqual((got.payload.tools as { name: string }[]).map(({ name }) => name),
          section.tools.map(({ name }) => name))
        // MC-J3: a client that expected schemas is told where they are.
        assert.match(String(got.payload.schemas), /nessie_tool_section_get/)

        const index = await mcp.call('nessie_tool_section_list', { section: section.id })
        assert.deepEqual(index.payload.tools, got.payload.tools)
      }
      t.diagnostic(`Largest section with ${teams} team(s): ${largest} characters`)
    } finally {
      await mcp.close()
    }
  }
})

test('MC-S1: the section answers say what is missing and where to look', async () => {
  const mcp = await connectFullRegistry()
  try {
    for (const name of ['nessie_tool_section_list', 'nessie_tool_section_get']) {
      const missing = await mcp.call(name, { section: 'no-such-section' })
      assert.equal(missing.isError, true)
      assert.equal(missing.payload.code, 'MCP_TOOL_SECTION_NOT_FOUND')
    }
    const missingDomain = await mcp.call('nessie_tool_section_list', { domain: 'no-such-domain' })
    assert.equal(missingDomain.isError, true)
    assert.equal(missingDomain.payload.code, 'MCP_TOOL_DOMAIN_NOT_FOUND')
    // MC-F8: a tool in any section is found by name without a full list.
    const named = await mcp.call('nessie_tool_section_get', { tools: ['nessie_finance_overview', 'nessie_task_search'] })
    assert.deepEqual((named.payload.tools as { name: string; inputSchema: { type: string } }[])
      .map(({ name, inputSchema }) => [name, inputSchema.type]),
    [['nessie_finance_overview', 'object'], ['nessie_task_search', 'object']])
  } finally {
    await mcp.close()
  }
})

test('MC-S2: tools/list and the instructions are byte-identical across credentials', async () => {
  const read = async (scopes: Parameters<typeof connectFullRegistry>[0]) => {
    const mcp = await connectFullRegistry(scopes)
    try {
      return {
        instructions: mcp.client.getInstructions(),
        tools: JSON.stringify(await mcp.client.listTools()),
        sections: (await mcp.call('nessie_tool_section_list')).text,
        section: (await mcp.call('nessie_tool_section_get', { section: 'projects' })).text,
      }
    } finally {
      await mcp.close()
    }
  }
  const reader = await read({ scopes: ['boards_read'] })
  const writer = await read({ scopes: ['boards_read', 'boards_write', 'documents_read', 'clients_send', 'finance_write'] })
  assert.equal(writer.instructions, reader.instructions)
  assert.equal(writer.tools, reader.tools)
  assert.equal(writer.section, reader.section)
  // The section list differs only in which scopes each credential lacks.
  const withoutMissing = (text: string) => JSON.stringify((JSON.parse(text) as { sections: Record<string, unknown>[] })
    .sections.map(section => ({ ...section, missingScopes: undefined })))
  assert.equal(withoutMissing(writer.sections), withoutMissing(reader.sections))
  assert.notEqual(writer.sections, reader.sections)
  // MC-S3: the same answer twice.
  assert.equal((await read({ scopes: ['boards_read'] })).sections, reader.sections)
  // The instructions differ only by what already differs: several teams.
  const twoTeams = await read({ scopes: ['boards_read'], teams: 2 })
  assert.equal(twoTeams.tools, reader.tools)
  assert.notEqual(twoTeams.instructions, reader.instructions)
})

test('MC-S2: a fixed team URL lists the same tools and refuses another team only when a call is made', async () => {
  const open = await connectFullRegistry({ scopes: ['boards_read'], teams: 2 })
  const fixed = await connectFullRegistry({ scopes: ['boards_read'], teams: 2, pathTeamId: 'team-a' })
  try {
    assert.equal(JSON.stringify(await fixed.client.listTools()), JSON.stringify(await open.client.listTools()),
      'the fixed URL changes no tool schema')
    // The call adapter holds the target: the same team, or none, runs; another team is refused.
    // The fixture's context has no database, so a call that is admitted fails inside the tool, with no team code.
    const run = (teamId?: string) => fixed.call('nessie_tool_run_read', {
      name: 'nessie_project_list', arguments: {}, ...(teamId ? { teamId } : {}) })
    assert.equal((await run()).payload.code, undefined, 'no teamId reaches the fixed team')
    assert.equal((await run('team-a')).payload.code, undefined, 'the fixed team’s own id is admitted')
    const direct = await fixed.call('nessie_project_list', { teamId: 'team-b' })
    assert.equal(direct.payload.code, 'TEAM_NOT_CONNECTED', 'a direct call for another team')
    const viaRunner = await fixed.call('nessie_tool_run_read', { name: 'nessie_project_list', arguments: {}, teamId: 'team-b' })
    assert.equal(viaRunner.payload.code, 'TEAM_NOT_CONNECTED', 'a runner call for another team')
  } finally {
    await open.close()
    await fixed.close()
  }
})

test('results are compact JSON', async () => {
  const mcp = await connectFullRegistry()
  try {
    const list = await mcp.call('nessie_tool_section_list')
    assert.equal(list.text, JSON.stringify(list.payload))
  } finally {
    await mcp.close()
  }
})

test('a text result over 50,000 characters is logged by tool name and returned whole', t => {
  const warnings: string[] = []
  t.mock.method(console, 'warn', (message: string) => { warnings.push(message) })
  const text = (length: number) => ({ content: [{ type: 'text' as const, text: 'x'.repeat(length) }] })
  assert.equal(noteLargeResult('nessie_board_get', text(50_000)).content[0]!.text.length, 50_000)
  assert.deepEqual(warnings, [])
  const large = noteLargeResult('nessie_board_get', text(50_001))
  assert.equal((large.content[0] as { text: string }).text.length, 50_001, 'nothing is cut')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /nessie_board_get returned 50001 characters/)
})

test('SK-S5 and SK-H4: every skill is the same bytes for every credential and team, and needs no scope', async () => {
  const sections = fullRegistrySections()
  const read = async (options: Parameters<typeof connectFullRegistry>[0]) => {
    const mcp = await connectFullRegistry(options)
    try {
      const skills: string[] = []
      for (const id of sections.flatMap(section => [section.skill.id, ...section.workflows.map(skill => skill.id)])) {
        const got = await mcp.call('nessie_skill_get', { skill: id })
        assert.equal(got.isError, false, `${id}: ${got.text}`)
        skills.push(got.text)
      }
      return skills
    } finally {
      await mcp.close()
    }
  }
  const none = await read({ scopes: [], teams: 0 })
  assert.deepEqual(await read({ scopes: ['boards_read', 'clients_send'], teams: 2 }), none)
  const projects = JSON.parse(none[0]!) as { skill: string; tools: { name: string; inputSchema: unknown }[] }
  assert.equal(projects.skill, renderSkill(sections[0]!.skill, sections))
  assert.ok(projects.tools.some(tool => tool.name === 'nessie_task_search' && tool.inputSchema))
  const mcp = await connectFullRegistry({ scopes: [] })
  try {
    const missing = await mcp.call('nessie_skill_get', { skill: 'projects.no-such-workflow' })
    assert.equal(missing.payload.code, 'MCP_SKILL_NOT_FOUND')
    // The matched refusal: the same credential runs a tool the skill names and is refused for its scope.
    const refused = await mcp.call('nessie_tool_run_read', { name: 'nessie_task_search', arguments: {} })
    assert.equal(refused.isError, true)
    assert.equal(refused.payload.scope, 'boards_read')
  } finally {
    await mcp.close()
  }
})
