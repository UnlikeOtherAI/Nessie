import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceDraftMutationResultSchema } from '@nessie/schemas'
import { FinanceNativeDocumentProposalSchema } from '@nessie/schemas/finance-native-legal'
import { financeMcpDbAvailable, openFinanceMcpFixture } from './fixtures/finance-mcp-journey.js'

test('native invoice and credit numbering, retained PDF and finalization over paired MCP', {
  skip: (!financeMcpDbAvailable || Boolean(process.env.CI)) && 'Use an exclusive loopback Finance journey database',
}, async t => {
  const f = await openFinanceMcpFixture()
  t.after(f.close)
  async function connect(token: string) {
    const client = new Client({ name: 'Document proposal acceptance', version: '1.0.0' })
    t.after(() => client.close())
    await client.connect(new StreamableHTTPClientTransport(new URL(f.mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    return client
  }
  const writer = await connect(f.tokens.full)
  const sibling = await connect(f.tokens.sibling)
  const reader = await connect(f.tokens.readOnly)
  const run = async (name: string, args: Record<string, unknown>, effect = 'read', client = writer) => {
    const result = await client.callTool({ name: 'nessie_tool_run_' + effect,
      arguments: { name: 'nessie_finance_' + name, arguments: args } }, undefined, { timeout: 60_000 })
    const content = result.content[0]
    assert.ok(content?.type === 'text')
    if (!content.text.startsWith('{')) assert.fail(content.text)
    return { error: result.isError === true, value: JSON.parse(content.text) }
  }
  const ok = async (result: ReturnType<typeof run>) => {
    const answer = await result
    assert.equal(answer.error, false, JSON.stringify(answer.value))
    return answer.value
  }
  const recover = (key: string, action: string) => ok(run('operation_get', { ledgerId: f.ledgerId, key, action }))
  const approve = async (action: string, command: { key: string }, subjectId: string) => {
    const args = { intent: { action, command } }
    const proposed = await run('document_propose', args, 'write')
    assert.equal(proposed.value.code, 'FINANCE_PERSON_REQUIRED', JSON.stringify(proposed.value))
    const pending = FinanceNativeDocumentProposalSchema.parse(proposed.value.proposal)
    assert.equal(pending.status, 'pending')
    assert.equal(pending.review.subjectId, subjectId)
    assert.equal((await recover(command.key, action)).receipt, null)
    assert.deepEqual((await run('document_propose', args, 'write')).value.proposal, pending)
    const accepted = await f.person('POST', `/api/finance/proposals/${pending.id}/decision`, {
      decision: 'approved', intentHash: pending.intentHash,
    })
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body))
    const done = FinanceNativeDocumentProposalSchema.parse(accepted.body?.data)
    assert.equal(done.status, 'completed')
    assert.ok(done.receipt)
    assert.equal(done.receipt.actor.agentId, null)
    assert.deepEqual(await ok(run('proposal_get', { proposalId: pending.id })), done)
    assert.deepEqual((await recover(command.key, action)).receipt, done.receipt)
    return done.receipt
  }

  const issueDate = '2026-01-05'
  const draft = f.invoiceInput('77.00', issueDate)
  const written = await f.person('PUT', `/api/finance/drafts/${draft.draftId}`, draft)
  assert.equal(written.status, 200, JSON.stringify(written.body))
  const saved = FinanceDraftMutationResultSchema.parse(written.body?.data).receipt
  const revision = await ok(run('draft_revision_get', { ledgerId: f.ledgerId, draftId: draft.draftId }))
  assert.equal(revision.revision, saved.revision)
  const invoice = { key: randomUUID(), contractVersion: 1, ledgerId: f.ledgerId, draftId: draft.draftId,
    expectedDraftRevision: revision.revision, expectedDraftHash: revision.draftHash,
    issuer: f.issuer.configuration.reference, seriesId: f.invoiceSeries, facts: f.issuer.facts(issueDate) }
  const preview = await ok(run('invoice_review', { command: invoice }))
  assert.equal(preview.calculation.grossAmount, '92.40')
  const numbered = await approve('invoice.prepare', invoice, draft.draftId)
  const invoiceId = numbered.resultId
  const prepared = await ok(run('preparation_get', { ledgerId: f.ledgerId, kind: 'invoice', documentId: invoiceId }))
  assert.equal(prepared.preparation.state.lifecycle, 'prepared')
  assert.equal(prepared.preparation.state.issueOperationId, null)

  const checkFile = async (kind: 'invoice' | 'credit', documentId: string, artifactId: string, hash: string) => {
    const args = { ledgerId: f.ledgerId, documentId, kind, artifactId }
    const pdf = await ok(run('document_pdf_get', args))
    const bytes = Buffer.from(pdf.base64, 'base64')
    assert.equal(pdf.mime, 'application/pdf')
    assert.equal(bytes.length, pdf.byteLength)
    assert.equal(bytes.subarray(0, 5).toString('ascii'), '%PDF-')
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hash)
    assert.equal((await run('document_pdf_get', args, 'read', reader)).value.scope, 'clients_read')
    const crossed = await run('document_pdf_get', args, 'read', sibling)
    assert.equal(crossed.error, true)
    assert.equal(crossed.value.base64, undefined)
  }

  const issued = await f.prepareLegalFixture('invoice', invoiceId, async command => ({
    receipt: await approve('invoice.issue', command, invoiceId), replayed: false,
  }))
  assert.equal(issued.receipt.resultId, invoiceId)
  await checkFile('invoice', invoiceId, issued.artifact.artifactId, issued.artifact.sha256)
  const invoiceRead = await ok(run('document_get', { kind: 'invoice', documentId: invoiceId, snapshot: { ledgerId: f.ledgerId } }))
  assert.equal(invoiceRead.document.value.id, invoiceId)
  const creditReview = await ok(run('credit_review', { query: { ledgerId: f.ledgerId, originalInvoiceId: invoiceId } }))
  const credit = { key: randomUUID(), contractVersion: 1, ledgerId: f.ledgerId, issuer: invoice.issuer,
    originalInvoiceId: invoiceId, seriesId: f.creditSeries, issueDate, reason: 'Observed reduced price',
    expectedCorrectionSequence: creditReview.expectedCorrectionSequence,
    correction: { correctionCase: 'agreed_price_reduction', eventDate: issueDate, vatStatusUnchanged: true,
      refundOrOffsetDate: null, accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null,
      retentionExtensionThrough: null, legalHold: false }, lines: [{ lineId: 'line-1', netAmount: '10.00', quantity: '1' }] }
  const creditId = (await approve('credit.prepare', credit, invoiceId)).resultId
  const corrected = await f.prepareLegalFixture('credit', creditId, async command => ({
    receipt: await approve('credit.issue', command, creditId), replayed: false,
  }))
  await checkFile('credit', creditId, corrected.artifact.artifactId, corrected.artifact.sha256)
  const creditRead = await ok(run('document_get', { kind: 'credit', documentId: creditId, snapshot: { ledgerId: f.ledgerId } }))
  assert.equal(creditRead.document.value.originalInvoiceId, invoiceId)
  assert.equal(creditRead.document.value.calculation.grossAmount, '12.00')
})
