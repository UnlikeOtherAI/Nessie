import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceMailProposalSchema } from '@nessie/schemas/finance-native-legal'
import { financeMcpDbAvailable, openFinanceMcpFixture } from './fixtures/finance-mcp-journey.js'

test('approved Finance sends keep observed SMTP acceptance and never repeat an uncertain send', {
  skip: (!financeMcpDbAvailable || Boolean(process.env.CI)) && 'Use an exclusive loopback Finance journey database',
}, async t => {
  const f = await openFinanceMcpFixture({ localMailbox: true })
  t.after(f.close)
  assert.ok(f.mailbox)
  const mail = f.mailbox
  const client = new Client({ name: 'Finance local SMTP acceptance', version: '1.0.0' })
  t.after(() => client.close())
  await client.connect(new StreamableHTTPClientTransport(new URL(f.mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${f.tokens.full}` } },
  }))
  const run = async (name: string, args: Record<string, unknown>, effect = 'read') => {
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
  const date = new Date().toISOString().slice(0, 10)
  for (const loseReply of [false, true]) {
    const draft = f.invoiceInput('88.00', date)
    const written = await f.person('PUT', `/api/finance/drafts/${draft.draftId}`, draft)
    assert.equal(written.status, 200, JSON.stringify(written.body))
    const revision = await ok(run('draft_revision_get', { ledgerId: f.ledgerId, draftId: draft.draftId }))
    const numbered = await f.person('POST', '/api/finance/native/invoices/prepare', { contractVersion: 1,
      key: randomUUID(), ledgerId: f.ledgerId, draftId: draft.draftId, expectedDraftRevision: revision.revision,
      expectedDraftHash: revision.draftHash, issuer: f.issuer.configuration.reference,
      seriesId: f.invoiceSeries, facts: f.issuer.facts(date) })
    assert.equal(numbered.status, 200, JSON.stringify(numbered.body))
    const documentId = (numbered.body?.data as { receipt: { resultId: string } }).receipt.resultId
    const artifact = await f.person('POST', '/api/finance/native/artifacts/prepare', {
      ledgerId: f.ledgerId, documentId, kind: 'invoice', locale: 'en-GB', format: 'pdf',
    })
    assert.equal(artifact.status, 200, JSON.stringify(artifact.body))
    const pdf = artifact.body?.data as { artifactId: string; sha256: string }
    const selection = { ledgerId: f.ledgerId, documentId, documentKind: 'invoice', artifactId: pdf.artifactId }
    const review = await ok(run('document_mail_review', { selection }))
    assert.equal(review.blocked, null)
    assert.equal(review.attempt, null)
    const before = mail.captured()
    const command = { key: randomUUID(), selection, message: { senderId: review.senders[0].id,
      sender: mail.sender, recipient: review.recipient, body: 'Synthetic local Finance delivery.',
      subject: review.number, pdfSha256: pdf.sha256 } }
    const proposed = await run('document_mail_propose', { command }, 'write')
    assert.equal(proposed.value.code, 'FINANCE_PERSON_REQUIRED', JSON.stringify(proposed.value))
    const pending = FinanceMailProposalSchema.parse(proposed.value.proposal)
    assert.equal(pending.status, 'pending')
    assert.equal(mail.captured(), before)
    if (loseReply) mail.dropNextReply()
    const decision = () => f.person('POST', `/api/finance/proposals/${pending.id}/decision`, {
      decision: 'approved', intentHash: pending.intentHash,
    })
    const accepted = await decision()
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body))
    const retained = FinanceMailProposalSchema.parse(accepted.body?.data)
    assert.equal(retained.status, loseReply ? 'delivery_unknown' : 'completed')
    if (loseReply) assert.equal(retained.receipt, null)
    else {
      assert.equal(retained.receipt?.outcome, 'smtp_accepted')
      assert.equal(retained.receipt?.attemptId, command.key)
      assert.equal(retained.receipt?.pdfSha256, pdf.sha256)
    }
    assert.deepEqual(await ok(run('proposal_get', { proposalId: pending.id })), retained)
    assert.deepEqual((await decision()).body?.data, retained)
    assert.deepEqual((await run('document_mail_propose', { command }, 'write')).value.proposal, retained)
    assert.equal((await run('proposal_cancel', { proposalId: pending.id }, 'write')).error, true)
    assert.equal(mail.captured(), before + 1)
  }
})
