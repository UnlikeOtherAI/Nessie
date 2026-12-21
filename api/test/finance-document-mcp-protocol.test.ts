import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceDraftMutationResultSchema } from '@nessie/schemas'
import { FinanceNativeDocumentProposalSchema, FinanceNativeEvidenceProposalSchema,
  type FinanceNativeLegalRecordCommand, type FinanceNativeLegalStatement } from '@nessie/schemas/finance-native-legal'
import { financeMcpDbAvailable, openFinanceMcpDocumentFixture } from './fixtures/finance-mcp-journey.js'

const documentJourney = (country: 'GB' | 'CZ') => test(
  country + ' invoice and credit numbering, retained evidence, PDF and finalization over paired MCP', {
  skip: (!financeMcpDbAvailable || Boolean(process.env.CI)) && 'Use an exclusive loopback Finance journey database',
}, async t => {
  const started = Date.now()
  const f = await openFinanceMcpDocumentFixture(country)
  t.diagnostic(`Fixture ready in ${Date.now() - started}ms`)
  const clients: Client[] = []
  t.after(async () => {
    await Promise.allSettled(clients.map(client => client.close()))
    await f.close()
  })
  async function connect(token: string) {
    const client = new Client({ name: 'Document proposal acceptance', version: '1.0.0' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(f.mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    return client
  }
  const writer = await connect(f.tokens.full)
  const sibling = await connect(f.tokens.sibling)
  const reader = await connect(f.tokens.readOnly)
  const trace = async <T>(stage: string, work: () => Promise<T>) => {
    f.diagnostics.reset()
    const start = Date.now()
    try {
      return await work()
    } catch (cause) {
      throw new Error(`${stage} failed after ${Date.now() - start}ms: ${JSON.stringify(f.diagnostics.read())}`, { cause })
    }
  }
  const run = async (name: string, args: Record<string, unknown>, effect = 'read', client = writer) => {
    const intent = args.intent as { action?: string } | undefined
    const stage = intent?.action ? name + ' ' + intent.action : name
    return trace(stage, async () => {
      const result = await client.callTool({ name: 'nessie_tool_run_' + effect,
        arguments: { name: 'nessie_finance_' + name, arguments: args } }, undefined, { timeout: 60_000 })
      const content = result.content[0]
      assert.ok(content?.type === 'text', 'Expected a structured Finance result')
      if (!content.text.startsWith('{')) assert.fail('Finance returned a non-JSON response')
      return { stage, error: result.isError === true, value: JSON.parse(content.text),
        diagnostics: f.diagnostics.read() }
    })
  }
  const ok = async (result: ReturnType<typeof run>) => {
    const answer = await result
    assert.equal(answer.error, false,
      `${answer.stage}: ${answer.value.code ?? 'unknown refusal'} ${JSON.stringify(answer.diagnostics)}`)
    return answer.value
  }
  const recover = (key: string, action: string) => ok(run('operation_get', { ledgerId: f.ledgerId, key, action }))
  const decide = (action: string, proposalId: string, input: Record<string, unknown>, expect = 200) =>
    trace('signed decision ' + action, async () => {
      const answer = await f.person('POST', `/api/v1/finance/proposals/${proposalId}/decision`, input)
      assert.equal(answer.status, expect, `Signed Finance decision returned HTTP ${answer.status}`)
      return answer.body?.data
    })
  const approveEvidence = async (action: 'availability.record' | 'retention.extend',
    command: FinanceNativeLegalRecordCommand) => {
    const args = { intent: { action, command } }
    const result = await run('document_evidence_propose', args, 'write')
    assert.equal(result.value.code, 'FINANCE_PERSON_REQUIRED', JSON.stringify(result.value))
    const pending = FinanceNativeEvidenceProposalSchema.parse(result.value.proposal)
    assert.equal(pending.status, 'pending')
    assert.match(result.value.page, /[?]evidenceProposal=/)
    assert.deepEqual(pending.review.evidence, command.evidence)
    assert.equal(command.statement.target.kind, 'document')
    const operation = command.statement.target.documentKind + '.' + action
    assert.equal((await recover(command.key, operation)).receipt, null)
    const accepted = await decide(operation, pending.id, {
      decision: 'approved', intentHash: pending.intentHash,
    })
    const done = FinanceNativeEvidenceProposalSchema.parse(accepted)
    assert.equal(done.status, 'completed')
    assert.ok(done.receipt)
    assert.equal(done.receipt.actor.agentId, null)
    assert.deepEqual(await ok(run('proposal_get', { proposalId: pending.id })), done)
    assert.deepEqual((await recover(command.key, operation)).receipt, done.receipt)
    assert.deepEqual((await run('document_evidence_propose', args, 'write')).value.proposal, done)
    return { receipt: done.receipt, replayed: false }
  }
  const recordEvidence = async (command: FinanceNativeLegalRecordCommand) => {
    const { statement } = command
    if (statement.kind !== 'responsibility') return approveEvidence('availability.record', command)
    assert.equal(statement.target.kind, 'document')
    const request = { contractVersion: 1, key: command.key, ledgerId: command.ledgerId, target: statement.target,
      referenceId: statement.referenceId, role: statement.role }
    const args = { intent: { action: 'responsibility.request', command: request } }
    const result = await run('document_evidence_propose', args, 'write')
    assert.equal(result.value.code, 'FINANCE_PERSON_REQUIRED', JSON.stringify(result.value))
    const pending = FinanceNativeEvidenceProposalSchema.parse(result.value.proposal)
    assert.equal(pending.review.role, statement.role)
    assert.equal(pending.review.evidence, null)
    assert.equal(pending.review.statement, null)
    const action = statement.target.documentKind + '.responsibility.record'
    const decision = { decision: 'approved', intentHash: pending.intentHash }
    await decide(action + ' without declaration', pending.id, decision, 400)
    assert.equal((await recover(command.key, action)).receipt, null)
    const accepted = await decide(action, pending.id, { ...decision,
      declaration: { text: statement.statement, source: command.evidence } })
    const done = FinanceNativeEvidenceProposalSchema.parse(accepted)
    assert.equal(done.status, 'completed')
    assert.ok(done.receipt)
    assert.equal(done.receipt.actor.humanSubject, statement.subject)
    assert.equal(done.receipt.actor.agentId, null)
    assert.deepEqual(await ok(run('proposal_get', { proposalId: pending.id })), done)
    assert.deepEqual((await recover(command.key, action)).receipt, done.receipt)
    return { receipt: done.receipt, replayed: false }
  }
  const approve = async (action: string, command: { key: string }, subjectId: string) => {
    const args = { intent: { action, command } }
    const proposed = await run('document_propose', args, 'write')
    assert.equal(proposed.value.code, 'FINANCE_PERSON_REQUIRED', JSON.stringify(proposed.value))
    const pending = FinanceNativeDocumentProposalSchema.parse(proposed.value.proposal)
    assert.equal(pending.status, 'pending')
    assert.equal(pending.review.subjectId, subjectId)
    assert.equal((await recover(command.key, action)).receipt, null)
    assert.deepEqual((await run('document_propose', args, 'write')).value.proposal, pending)
    const accepted = await decide(action, pending.id, {
      decision: 'approved', intentHash: pending.intentHash,
    })
    const done = FinanceNativeDocumentProposalSchema.parse(accepted)
    assert.equal(done.status, 'completed')
    assert.ok(done.receipt)
    assert.equal(done.receipt.actor.agentId, null)
    assert.deepEqual(await ok(run('proposal_get', { proposalId: pending.id })), done)
    assert.deepEqual((await recover(command.key, action)).receipt, done.receipt)
    return done.receipt
  }

  const issueDate = country === 'CZ' ? '2026-11-08' : '2026-01-05'
  const draft = f.invoiceInput('77.00', issueDate)
  const written = await f.person('PUT', `/api/v1/finance/drafts/${draft.draftId}`, draft)
  assert.equal(written.status, 200, JSON.stringify(written.body))
  const saved = FinanceDraftMutationResultSchema.parse(written.body?.data).receipt
  const revision = await ok(run('draft_get', { mode: 'revision', ledgerId: f.ledgerId, draftId: draft.draftId }))
  assert.equal(revision.revision, saved.revision)
  const invoice = { key: randomUUID(), contractVersion: 1, ledgerId: f.ledgerId, draftId: draft.draftId,
    expectedDraftRevision: revision.revision, expectedDraftHash: revision.draftHash,
    issuer: f.issuer.configuration.reference, seriesId: f.invoiceSeries, facts: f.issuer.facts(issueDate) }
  const preview = await ok(run('invoice_review', { command: invoice }))
  assert.equal(preview.calculation.grossAmount, country === 'CZ' ? '93.17' : '92.40')
  const numbered = await approve('invoice.prepare', invoice, draft.draftId)
  const invoiceId = numbered.resultId
  const prepared = await ok(run('preparation_get', { ledgerId: f.ledgerId, kind: 'invoice', documentId: invoiceId }))
  assert.equal(prepared.preparation.state.lifecycle, 'prepared')
  assert.equal(prepared.preparation.state.issueOperationId, null)

  const freeze = (kind: 'invoice' | 'credit', documentId: string) => {
    const args = { ledgerId: f.ledgerId, kind, documentId, locale: country === 'CZ' ? 'cs-CZ' : 'en-GB' }
    return ok(run('document_pdf_prepare', args, 'write'))
  }
  const frozen = await freeze('invoice', invoiceId)
  assert.equal(frozen.documentId, invoiceId)
  assert.deepEqual(await freeze('invoice', invoiceId), frozen)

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
  }), recordEvidence, frozen)
  assert.equal(issued.receipt.resultId, invoiceId)
  assert.equal(issued.artifact.artifactId, frozen.artifactId)
  await checkFile('invoice', invoiceId, issued.artifact.artifactId, issued.artifact.sha256)
  const invoiceRead = await ok(run('document_get', { kind: 'invoice', documentId: invoiceId, snapshot: { ledgerId: f.ledgerId } }))
  assert.equal(invoiceRead.document.value.id, invoiceId)
  const creditReview = await ok(run('credit_review', { query: { ledgerId: f.ledgerId, originalInvoiceId: invoiceId } }))
  const credit = { key: randomUUID(), contractVersion: 1, ledgerId: f.ledgerId, issuer: invoice.issuer,
    originalInvoiceId: invoiceId, seriesId: f.creditSeries, issueDate, reason: 'Observed reduced price',
    expectedCorrectionSequence: creditReview.expectedCorrectionSequence,
    correction: { correctionCase: 'agreed_price_reduction', eventDate: issueDate, vatStatusUnchanged: true,
      refundOrOffsetDate: null, accountingPeriodEnd: '2026-12-31', vatPeriodEnd: country === 'CZ' ? '2026-11-30' : null,
      retentionExtensionThrough: null, legalHold: false }, lines: [{ lineId: 'line-1', netAmount: '10.00', quantity: '1' }] }
  const creditId = (await approve('credit.prepare', credit, invoiceId)).resultId
  const creditPdf = await freeze('credit', creditId)
  const corrected = await f.prepareLegalFixture('credit', creditId, async command => ({
    receipt: await approve('credit.issue', command, creditId), replayed: false,
  }), recordEvidence, creditPdf)
  assert.equal(corrected.artifact.artifactId, creditPdf.artifactId)
  await checkFile('credit', creditId, corrected.artifact.artifactId, corrected.artifact.sha256)
  const creditRead = await ok(run('document_get', { kind: 'credit', documentId: creditId, snapshot: { ledgerId: f.ledgerId } }))
  assert.equal(creditRead.document.value.originalInvoiceId, invoiceId)
  assert.equal(creditRead.document.value.calculation.grossAmount, country === 'CZ' ? '12.10' : '12.00')
  const statement: FinanceNativeLegalStatement = { kind: 'retention', target: issued.command.preparation.target,
    reason: 'statutory_extension', retainThrough: '2099-12-31', claimReference: null, settlementPeriodEnd: null,
    occurredAt: issueDate + 'T00:00:00.000Z', explanation: 'Synthetic retention extension evidence.' }
  const evidence = await f.storeLegalOriginal(statement)
  const extension = await approveEvidence('retention.extend', { contractVersion: 1, key: randomUUID(),
    ledgerId: f.ledgerId, statement, evidence, expectedAttemptRevision: 0 })
  const retained = await ok(run('preparation_get', { ledgerId: f.ledgerId, kind: 'invoice', documentId: invoiceId }))
  assert.equal(retained.preparation.state.retention.minimumRetainThrough, '2099-12-31')
  const history = await ok(run('legal_evidence_list', { query: { ledgerId: f.ledgerId, target: statement.target } }))
  const recordedExtension = history.records.find((record: { id: string }) => record.id === extension.receipt.resultId)
  assert.deepEqual(recordedExtension?.statement, statement)
  assert.deepEqual(recordedExtension?.source, evidence)
  assert.ok(history.records.some((record: { id: string }) => record.id === issued.availability.record.receipt.resultId))
  if (country === 'CZ') {
    const declarations = history.records.filter((record: { statement: { kind: string } }) =>
      record.statement.kind === 'responsibility')
    assert.equal(declarations.length, 2)
    assert.ok(declarations.every((record: { statement: { subject: string } }) =>
      record.statement.subject === issued.receipt.actor.humanSubject))
  }
  const request = { contractVersion: 1, key: randomUUID(), ledgerId: f.ledgerId,
    target: issued.command.preparation.target, referenceId: randomUUID(), role: 'transaction_responsible' }
  const refused = await run('document_evidence_propose', { intent: {
    action: 'responsibility.request', command: request,
  } }, 'write')
  assert.equal(refused.error, true)
  assert.equal(refused.value.proposal, undefined)
})

documentJourney('GB')
documentJourney('CZ')
