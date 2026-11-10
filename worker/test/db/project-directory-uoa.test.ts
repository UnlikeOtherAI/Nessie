import assert from 'node:assert/strict'
import { runProjectListTool } from '../../src/run/pa-tools/team-structure.js'
import { seedUoaProjectOperator } from './project-operator-uoa-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('a CTO discovers projects through the current UOA subject and selected team', async (t) => {
  const { context, authority } = await seedUoaProjectOperator(t)

  const result = await runProjectListTool(context, {})
  assert.match(result.outputPreview, /\[Nessie\]/)
  assert.match(result.outputPreview, /Live UOA team/)
  assert.doesNotMatch(result.outputPreview, /\[Other\]|other-team-/)
  assert.ok(authority.requestCount() > 0, 'the directory is read through signed upstream requests')
})
