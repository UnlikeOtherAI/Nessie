import assert from 'node:assert/strict'
import test from 'node:test'

import {
  PROJECTS_SHARED_RULES,
  TOOL_CATEGORIES,
  UPDATE_TICKET_SURFACE_DIFFERENCES,
  UpdateTicketFieldsInputSchema,
  renderCategorySkillGuide,
  updateTicketFieldsFor,
  updateTicketInputSchemaFor,
} from '../index.js'

const ID_A = '00000000-0000-4000-8000-000000000010'
const ID_B = '00000000-0000-4000-8000-000000000020'

test('UpdateTicketFieldsInputSchema normalises parentTicketId and rejects conflicting aliases', () => {
  const viaAlias = UpdateTicketFieldsInputSchema.parse({
    title: '  Keep trimmed  ',
    parentTicketId: ID_A,
    storyPoints: 5,
    dueDate: '2026-12-20',
    fieldValues: { [ID_B]: 'ready' },
  })
  assert.equal(viaAlias.title, 'Keep trimmed')
  assert.equal(viaAlias.parentTaskId, ID_A)
  assert.equal(viaAlias.storyPoints, 5)
  assert.ok(viaAlias.dueDate instanceof Date)
  assert.deepEqual(viaAlias.fieldValues, { [ID_B]: 'ready' })

  const clearing = UpdateTicketFieldsInputSchema.parse({
    parentTicketId: null,
    dueDate: null,
    storyPoints: null,
    typeId: null,
  })
  assert.equal(clearing.parentTaskId, null)
  assert.equal(clearing.dueDate, null)
  assert.equal(clearing.storyPoints, null)
  assert.equal(clearing.typeId, null)

  assert.throws(
    () => UpdateTicketFieldsInputSchema.parse({ parentTaskId: ID_A, parentTicketId: ID_B }),
    /same epic/u,
  )
  assert.throws(
    () => UpdateTicketFieldsInputSchema.parse({ title: '   ' }),
  )
})

test('updateTicketFieldsFor enforces surface differences across route, builtin, and mcp', () => {
  const routeKeys = Object.keys(updateTicketFieldsFor('route'))
  const builtinKeys = Object.keys(updateTicketFieldsFor('builtin'))
  const mcpKeys = Object.keys(updateTicketFieldsFor('mcp'))

  assert.ok(routeKeys.includes('archivedAt'))
  assert.ok(routeKeys.includes('attachmentIds'))
  for (const hidden of UPDATE_TICKET_SURFACE_DIFFERENCES.mcp.notOffered) {
    assert.ok(!mcpKeys.includes(hidden))
    assert.ok(!builtinKeys.includes(hidden))
  }
  assert.deepEqual(builtinKeys.sort(), mcpKeys.sort())
  assert.ok(mcpKeys.includes('storyPoints'))
  assert.ok(mcpKeys.includes('fieldValues'))
  assert.ok(mcpKeys.includes('parentTicketId'))
  assert.throws(() => updateTicketFieldsFor('mcp', { archivedAt: 'not allowed' }))

  const builtinParser = updateTicketInputSchemaFor('builtin')
  const mcpParser = updateTicketInputSchemaFor('mcp')
  for (const parser of [builtinParser, mcpParser]) {
    assert.throws(() => parser.parse({ archivedAt: '2026-12-20' }))
    assert.throws(() => parser.parse({ attachmentIds: [ID_A] }))
    assert.throws(() => parser.parse({ parentTaskId: ID_A, parentTicketId: ID_B }), /same epic/u)
    assert.equal(parser.parse({ parentTicketId: ID_A }).parentTaskId, ID_A)
  }
})

test('TOOL_CATEGORIES enforces mutually exclusive operatingGuide vs skillGuide (MCP P9)', () => {
  for (const category of TOOL_CATEGORIES) {
    const hasOperating = 'operatingGuide' in category && Array.isArray(category.operatingGuide)
    const hasSkill = 'skillGuide' in category && Boolean(category.skillGuide)
    assert.notEqual(
      hasOperating,
      hasSkill,
      `category ${category.id} must have either operatingGuide or skillGuide, never both or neither`,
    )
  }
  const projects = TOOL_CATEGORIES.find((entry) => entry.id === 'projects')
  assert.ok(projects && 'skillGuide' in projects)
  const rendered = renderCategorySkillGuide(projects.skillGuide)
  for (const rule of PROJECTS_SHARED_RULES) {
    assert.ok(rendered.includes(rule), `rendered projects guide includes shared rule: ${rule}`)
  }
  assert.match(rendered, /ticket → document/u)
})
