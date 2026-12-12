import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceMailProposalSchema, FinanceMailStatusSchema } from '@nessie/schemas/finance-native-legal'
import { financeMcpDbAvailable, openFinanceMcpDocumentFixture } from './fixtures/finance-mcp-journey.js'

test('approved Finance sends keep observed SMTP acceptance and never repeat an uncertain send', {
  skip: (!financeMcpDbAvailable || Boolean(process.env.CI)) && 'Use an exclusive loopback Finance journey database',
}, async t => {
  const f = await openFinanceMcpDocumentFixture('GB', { localMailbox: true })
  const clients: Client[] = []
  t.after(async () => {
    await Promise.allSettled(clients.map(client => client.close()))
    await f.close()
  })
  assert.ok(f.mailbox)
  const mail = f.mailbox
  const connect = async (token: string) => {
    const client = new Client({ name: 'Finance local SMTP acceptance', version: '1.0.0' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(f.mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }))
    return client
  }
  const client = await connect(f.tokens.full)
  const mailboxCredential = await f.mintCredential('read exact outbound attempt', ['finance_read', 'clients_read', 'mail_read'])
  const mailboxReader = await connect(mailboxCredential.token)
  const run = async (name: string, args: Record<string, unknown>, effect = 'read', through = client) => {
    const result = await through.callTool({ name: 'nessie_tool_run_' + effect,
      arguments: { name: 'nessie_finance_' + name, arguments: args } }, undefined, { timeout: 60_000 })
    assert.ok(Array.isArray(result.content))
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
    const params = new URLSearchParams({ ledgerId: selection.ledgerId, documentKind: selection.documentKind,
      artifactId: selection.artifactId })
    const browser = await f.person('GET', `/api/finance/native/preparations/${documentId}/email?${params}`)
    assert.equal(browser.status, 200, JSON.stringify(browser.body))
    const browserStatus = FinanceMailStatusSchema.parse(browser.body?.data)
    const attempt = browserStatus.attempt
    assert.ok(attempt)
    assert.deepEqual([attempt.from, attempt.to, attempt.subject, attempt.body],
      [command.message.sender, command.message.recipient, command.message.subject, command.message.body])
    const paired = await ok(run('document_mail_review', { selection }))
    assert.deepEqual(paired.attempt, { state: attempt.state, observedAt: attempt.observedAt })
    const readAttempt = (through = mailboxReader, selected = selection) =>
      run('document_mail_attempt_get', { selection: selected }, 'read', through)
    const withheld = (outcome: Awaited<ReturnType<typeof run>>, reason: string) => {
      assert.equal(outcome.error, true)
      assert.equal(outcome.value.code, reason)
      assert.deepEqual(Object.keys(outcome.value).sort(), ['code', 'error'])
    }
    const noScope = await readAttempt(client)
    assert.equal(noScope.error, true)
    assert.equal(noScope.value.scope, 'mail_read')
    withheld(await readAttempt(), 'FINANCE_NATIVE_LEGAL_SOURCE_UNAVAILABLE')
    const mailbox = await f.prisma.mailboxConnection.findUniqueOrThrow({
      where: { id: attempt.senderId }, select: { ownershipRevision: true },
    })
    const grantId = randomUUID()
    await f.prisma.agentAccessCredential.update({
      where: { id: mailboxCredential.credential.id },
      data: {
        mailboxes: [{
          id: grantId, teamId: f.teamId, mailboxConnectionId: attempt.senderId,
          commsConnectionId: null, ownerUserId: null, providerAccountId: null,
          source: 'mailbox', sourceRevision: mailbox.ownershipRevision, createdAt: new Date().toISOString(),
        }],
      },
    })
    const exact = await ok(readAttempt())
    assert.deepEqual(exact, { ...selection, attemptId: command.key,
      attachment: { filename: browserStatus.filename, sha256: pdf.sha256, format: 'pdf', documentVersion: 1 },
      attempt: { from: attempt.from, to: attempt.to, subject: attempt.subject, body: attempt.body,
        state: attempt.state, observedAt: attempt.observedAt } })
    withheld(await readAttempt(mailboxReader, { ...selection, artifactId: randomUUID() }), 'FINANCE_NATIVE_LEGAL_NOT_FOUND')
    const audit = await f.lockAudit()
    const pendingRead = readAttempt()
    try {
      await audit.blocked()
      await f.prisma.agentAccessCredential.update({
        where: { id: mailboxCredential.credential.id },
        data: { mailboxes: [] },
      })
    } finally {
      await audit.release()
      await pendingRead.catch(() => undefined)
    }
    withheld(await pendingRead, 'FINANCE_NATIVE_LEGAL_SOURCE_UNAVAILABLE')
    assert.deepEqual(await ok(run('proposal_get', { proposalId: pending.id })), retained)
    assert.deepEqual((await decision()).body?.data, retained)
    assert.deepEqual((await run('document_mail_propose', { command }, 'write')).value.proposal, retained)
    assert.equal((await run('proposal_cancel', { proposalId: pending.id }, 'write')).error, true)
    assert.equal(mail.captured(), before + 1)
  }
})
