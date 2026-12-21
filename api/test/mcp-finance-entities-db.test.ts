import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceDraftMutationResultSchema } from '@nessie/schemas'

import { createFinanceEntity } from '../src/services/finance-entities/service.js'
import { financeMcpDbAvailable, openFinanceMcpDocumentFixture } from './fixtures/finance-mcp-journey.js'

/**
 * A team that keeps two companies (a UK Ltd and a Czech s.r.o.) gives a program the same reach the Finance
 * pages give a person: the overview lists both, and the draft tools work inside the company named by
 * `entityId`, with the default company when it is left out.
 */

// Tool answers are the canonical service JSON.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>
type Effect = 'read' | 'write' | 'delete'

test('a program reaches each business entity’s invoice drafts over paired MCP', {
  skip: (!financeMcpDbAvailable || Boolean(process.env.CI)) && 'Use an exclusive loopback Finance journey database',
}, async t => {
  const f = await openFinanceMcpDocumentFixture('GB')
  const clients: Client[] = []
  t.after(async () => {
    await Promise.allSettled(clients.map(client => client.close()))
    await f.close()
  })
  const scope = { organizationId: f.organizationId, teamId: f.teamId }
  const uk = await createFinanceEntity(f.prisma, scope, { name: 'UnlikeOtherAI Ltd', countryCode: 'GB',
    currency: 'GBP', vatRegistered: true })
  const cz = await createFinanceEntity(f.prisma, scope, { name: 'UnlikeOtherAI s.r.o.', countryCode: 'CZ',
    currency: 'CZK', vatRegistered: true })
  assert.equal(uk.isDefault, true)
  assert.equal(cz.isDefault, false)

  const writer = new Client({ name: 'Finance entities acceptance', version: '1.0.0' })
  clients.push(writer)
  await writer.connect(new StreamableHTTPClientTransport(new URL(f.mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${f.tokens.full}` } },
  }))
  const run = async (name: string, args: Json, effect: Effect = 'read') => {
    const result = await writer.callTool({ name: 'nessie_tool_run_' + effect,
      arguments: { name: 'nessie_finance_' + name, arguments: args } }, undefined, { timeout: 60_000 })
    const content = (result.content as Json[])[0]
    assert.ok(content?.type === 'text' && String(content.text).startsWith('{'), JSON.stringify(result.content))
    return { error: result.isError === true, value: JSON.parse(content.text) as Json }
  }
  const ok = async (name: string, args: Json, effect: Effect = 'read') => {
    const answer = await run(name, args, effect)
    assert.equal(answer.error, false, `${name}: ${JSON.stringify(answer.value)}`)
    return answer.value
  }

  // The overview names both companies and the default one.
  const overview = await ok('overview', {})
  assert.equal(overview.entities.defaultEntityId, uk.id)
  assert.deepEqual(overview.entities.entities.map((entity: Json) => [entity.id, entity.countryCode, entity.isDefault]),
    [[uk.id, 'GB', true], [cz.id, 'CZ', false]])
  const czOverview = await ok('overview', { entityId: cz.id })
  assert.equal(czOverview.entityId, cz.id)
  assert.match(czOverview.page, new RegExp(`[?&]entityId=${cz.id}$`))
  const unknown = await run('overview', { entityId: randomUUID() })
  assert.equal(unknown.value.code, 'FINANCE_ENTITY_NOT_FOUND', JSON.stringify(unknown.value))

  // A person keeps one draft in the Czech company, as the web does with `?entityId=`.
  const personDraft = f.invoiceInput('77.00', '2026-01-05')
  const written = await f.person('PUT',
    `/api/v1/finance/drafts/${personDraft.draftId}?entityId=${cz.id}`, personDraft)
  assert.equal(written.status, 200, JSON.stringify(written.body))
  const saved = FinanceDraftMutationResultSchema.parse(written.body?.data).receipt

  const ids = (inventory: Json) => (inventory.drafts as Json[]).map(draft => draft.id)
  assert.ok(!ids(await ok('draft_list', {})).includes(personDraft.draftId),
    'The default company does not show the Czech draft')
  assert.ok(ids(await ok('draft_list', { entityId: cz.id })).includes(personDraft.draftId))

  const elsewhere = await run('draft_get', { draftId: personDraft.draftId })
  assert.equal(elsewhere.error, true, 'The Czech draft is not in the default company')
  const read = await ok('draft_get', { draftId: personDraft.draftId, entityId: cz.id })
  assert.equal(read.draft.id, personDraft.draftId)
  assert.equal(read.draft.revision, saved.revision)
  assert.match(read.page, new RegExp(`[?&]entityId=${cz.id}$`))

  // A program creates its own draft in the Czech company and reads its receipt there.
  const programDraft = f.invoiceInput('12.00', '2026-01-06')
  const created = await ok('draft_write', { draft: programDraft, entityId: cz.id }, 'write')
  assert.match(created.page, new RegExp(`[?&]entityId=${cz.id}$`))
  const receipt = await ok('draft_get', { mode: 'receipt', receiptKey: programDraft.key, entityId: cz.id })
  assert.equal(receipt.receipt?.draftId, programDraft.draftId, JSON.stringify(receipt))
  const czDrafts = ids(await ok('draft_list', { entityId: cz.id }))
  assert.ok(czDrafts.includes(programDraft.draftId))
  assert.ok(!ids(await ok('draft_list', {})).includes(programDraft.draftId))
  const row = await f.prisma.financeDraft.findUniqueOrThrow({ where: { id: programDraft.draftId },
    select: { entityId: true } })
  assert.equal(row.entityId, cz.id)

  // Deleting works only inside the company that holds the draft.
  const remove = { action: 'delete', draft: { contractVersion: 1, key: randomUUID(),
    draftId: programDraft.draftId, expectedRevision: receipt.receipt.revision } }
  const refused = await run('draft_write', remove, 'delete')
  assert.equal(refused.error, true, 'The default company cannot delete the Czech draft')
  assert.ok(ids(await ok('draft_list', { entityId: cz.id })).includes(programDraft.draftId))
  const removed = await ok('draft_write', { ...remove, entityId: cz.id,
    draft: { ...remove.draft, key: randomUUID() } }, 'delete')
  assert.equal(removed.receipt.action, 'delete')
  assert.ok(!ids(await ok('draft_list', { entityId: cz.id })).includes(programDraft.draftId))
})
