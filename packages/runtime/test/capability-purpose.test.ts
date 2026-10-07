import assert from 'node:assert/strict'
import test from 'node:test'
import { capabilityPurposeBrief, preparePurposeCandidate, purposeCatalogueRevision } from '../src/capability-purpose.js'
import { ToolCatalog } from '../src/tool-catalog.js'

const operations = [{ name: 'form_submit', description: 'Submit a form to the permitted workspace.',
  inputSchema: { type: 'object', properties: { workspaceId: { type: 'string' } } } }]

test('missing and candidate metadata expose factual operations, with no invented capability', () => {
  for (const metadata of [undefined, {}, preparePurposeCandidate(operations)]) {
    const brief = capabilityPurposeBrief(metadata, purposeCatalogueRevision(operations), operations)
    assert.match(brief, /form_submit: Submit a form/)
    assert.match(brief, /unvalidated/)
    assert.doesNotMatch(brief, /browser|login|sales/)
  }
})

test('validated purpose expires when the schema revision changes', () => {
  const candidate = preparePurposeCandidate(operations)
  const descriptor = { ...candidate, status: 'validated', outcomes: ['Register the approved customer response.'] }
  assert.match(capabilityPurposeBrief(descriptor, candidate.catalogueRevision, operations), /approved customer response/)
  assert.doesNotMatch(capabilityPurposeBrief(descriptor, 'changed', operations), /approved customer response/)
  assert.equal(purposeCatalogueRevision([...operations].reverse()), candidate.catalogueRevision)
})

test('group outcomes remain scoped data outside the operation gateway schema', () => {
  const catalog = new ToolCatalog([{ capabilityId: 'forms', capabilityLabel: 'Forms',
    capabilityBrief: 'Submit permitted responses.', groupId: 'instance-a', groupLabel: 'Account A',
    groupBrief: 'Register the approved response.', summary: 'Submit',
    descriptor: { toolName: 'form_a', description: 'Submit', inputSchema: { type: 'object' } } }])
  assert.match(catalog.execute({ action: 'open', capabilityId: 'forms' }).output, /approved response/)
  assert.doesNotMatch(catalog.snapshot().descriptors[0]!.description, /Submit permitted responses/)
  assert.match(catalog.snapshot().instructions, /source-labelled catalogue data/)
})
