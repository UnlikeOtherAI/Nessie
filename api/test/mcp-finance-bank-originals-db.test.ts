import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { FinanceCashBankMatchProposalSchema, FinanceCashPageSchema, FinanceCashResultSchema,
  FinanceCashStatementProposalSchema, type FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { FinanceCashRecoveryResultSchema } from '@nessie/schemas/finance-cash-recovery'
import { z } from 'zod'
import { financeMcpDbAvailable, openFinanceMcpFixture } from './fixtures/finance-mcp-journey.js'

const dbTest = financeMcpDbAvailable ? test : test.skip
const cashPath = '/api/v1/finance/cash'
const proposalPath = '/api/v1/finance/proposals/'
const header = 'reference,date,description,amount\r\n'
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const csvFile = z.object({ filename: z.string(), mime: z.literal('text/csv'),
  byteLength: z.number(), base64: z.string() })

dbTest('signed bank originals preserve published storage and charge only a committed approval', {
  timeout: 900_000,
}, async t => {
  const f = await openFinanceMcpFixture({ cashOnly: true, withSuccessor: true })
  const { prisma, files, person, organizationId, teamId, accountId, recoveryPerson } = f
  assert.ok(recoveryPerson)
  const clients: Client[] = []
  t.after(async () => {
    try { await Promise.all(clients.map(client => client.close())) } finally { await f.close() }
  })
  const connect = async (token: string) => {
    const client = new Client({ name: 'Bank original custody acceptance', version: '1' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(f.mcpUrl), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }))
    return client
  }
  const program = await connect(f.tokens.full)
  const run = async (effect: 'read' | 'write', tool: string, args: object, client = program) => {
    const result = await client.callTool({ name: 'nessie_tool_run_' + effect, arguments: {
      name: 'nessie_finance_' + tool, arguments: args,
    } }, undefined, { timeout: 120_000 })
    const reply = result.content[0]
    assert.ok(reply?.type === 'text', tool)
    return { error: result.isError === true, data: JSON.parse(reply.text) as unknown }
  }
  const cash = async (command: FinanceCashCommand, key = randomUUID()) => {
    const saved = await person('POST', cashPath, { key, command })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    return FinanceCashResultSchema.parse(saved.body?.data).resultId
  }
  const download = (id: string) => fetch(f.origin + cashPath + '/statements/' + id + '/original', {
    headers: { authorization: 'Bearer ' + f.browserToken, origin: f.adminOrigin }, signal: AbortSignal.timeout(60_000),
  })
  const readOriginal = async (id: string, bytes: Buffer, filename: string) => {
    const response = await download(id)
    assert.equal(response.status, 200, id)
    assert.match(response.headers.get('content-type') ?? '', /^text\/csv/)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
    const paired = await run('read', 'receipt_get', { mode: 'file', kind: 'statement', recordId: id })
    assert.equal(paired.error, false, JSON.stringify(paired.data))
    assert.deepEqual(csvFile.parse(paired.data), { filename, mime: 'text/csv', byteLength: bytes.length,
      base64: bytes.toString('base64') })
  }
  const book = await prisma.financeCashBook.findUniqueOrThrow({
    where: { organizationId_teamId_entityKey: { organizationId, teamId, entityKey: 'default' } }, select: { id: true },
  })
  const { userId } = await prisma.agentAccessCredential.findUniqueOrThrow({ where: { id: f.credentialIds.full },
    select: { userId: true } })
  const fromMain = Buffer.from('\uFEFF' + header + 'MAIN-1,2026-02-15,"Printed, original",-1.00\r\n')
  const old = { bookId: book.id, accountId, filename: 'published.csv', endOn: new Date('2026-02-28'),
    closingAmount: '999.00', contentHash: hash(fromMain), importedBy: userId }
  // The published writer stored a raw CSV digest and a nullable inline source through the 060000 FK.
  const publishedId = randomUUID()
  await files.store({ organizationId, scope: { teamId }, uploaderId: null,
    attribution: { organizationId, teamId, userId, actorId: userId, actorType: 'user' },
    filename: old.filename, mime: 'application/octet-stream', body: Readable.from([fromMain]),
    onStored: async (db, attachment) => {
      await db.financeCashStatement.create({
        data: { ...old, id: publishedId, originalAttachmentId: attachment.id },
      })
      await db.financeCashStatementLine.create({ data: { statementId: publishedId, externalId: 'MAIN-1',
        bookedOn: new Date('2026-02-15'), description: 'Printed, original', amount: '-1.00',
        sourceRow: 2, bookId: book.id, accountId } })
    },
  })
  const inline = Buffer.from(header + 'INLINE-1,2026-03-15,Inline original,-2.00\r\n')
  const inlineRow = await prisma.financeCashStatement.create({ data: { ...old,
    endOn: new Date('2026-03-31'), filename: null, contentHash: hash(inline), original: Uint8Array.from(inline) } })
  await readOriginal(publishedId, fromMain, old.filename)
  await readOriginal(inlineRow.id, inline, 'statement.csv')

  const source = await cash({ action: 'account', name: 'Bank original source', date: '2026-11-01',
    opening: { currency: 'GBP', amount: '500.00' } })
  const destination = await cash({ action: 'account', name: 'Bank original recipient', date: '2026-11-01',
    opening: { currency: 'JPY', amount: '0' } })
  const principal = await cash({ action: 'transfer', accountId: source, destinationId: destination,
    description: 'Currency transfer', date: '2026-11-21', amount: '100.00', receivedAmount: '19000', feeAmount: '2.00',
  })
  const fee = await prisma.financeCashEntry.findFirstOrThrow({ where: { transferFeeForId: principal } })
  const combined = Buffer.from(header + 'WIRE-102,2026-11-21,Currency transfer with fee,-102.00\r\n')
  const input = { accountId: source, endDate: '2026-11-22', closingAmount: '398.00', filename: 'approved.csv',
    original: combined.toString('base64') }
  const command = { action: 'statementImport', source: input } as const
  const key = randomUUID()
  const open = () => run('write', 'cash_save', { key, command })
  const pending = await open()
  assert.equal(pending.error, true)
  const proposal = z.object({ code: z.literal('FINANCE_PERSON_REQUIRED'),
    proposal: FinanceCashStatementProposalSchema }).parse(pending.data).proposal
  const decide = (id: string, intentHash: string) => person('POST', proposalPath + id + '/decision',
    { decision: 'approved', intentHash })
  const counts = () => Promise.all([
    prisma.financeCashStatement.count({ where: { accountId: source } }),
    prisma.attachment.count({ where: { organizationId } }),
    prisma.storageUsageEvent.count({ where: { organizationId } }),
    prisma.financeCashMutation.count({ where: { bookId: book.id } }),
  ])
  const before = await counts()
  const budget = await prisma.budget.create({ data: { organizationId, scopeType: 'team', scopeId: teamId,
    storageLimitBytes: 1n } })
  const blocked = await decide(proposal.id, proposal.intentHash)
  assert.equal(blocked.status, 413, JSON.stringify(blocked.body))
  assert.equal(z.object({ error: z.object({ code: z.string() }) }).parse(blocked.body).error.code,
    'FINANCE_CASH_STORAGE_QUOTA')
  assert.deepEqual(await counts(), before)
  assert.deepEqual(FinanceCashStatementProposalSchema.parse((await run('read', 'proposal_get', {
    proposalId: proposal.id,
  })).data), proposal)
  const budgetLimit = (storageLimitBytes: bigint) => prisma.budget.update({ where: { id: budget.id },
    data: { storageLimitBytes } })
  await budgetLimit(1_000_000n)
  const approved = await decide(proposal.id, proposal.intentHash)
  assert.equal(approved.status, 200, JSON.stringify(approved.body))
  const completed = FinanceCashStatementProposalSchema.parse(approved.body?.data)
  assert.equal(completed.status, 'completed')
  assert.ok(completed.receipt)
  const statementId = completed.receipt.resultId
  const saved = await prisma.financeCashStatement.findUniqueOrThrow({ where: { id: statementId },
    select: { originalAttachmentId: true, original: true } })
  assert.equal(saved.original, null)
  assert.ok(saved.originalAttachmentId)
  const usage = await prisma.storageUsageEvent.findMany({ where: { attachmentId: saved.originalAttachmentId } })
  assert.deepEqual(usage.map(row => [row.teamId, Number(row.deltaBytes)]), [[teamId, combined.length]])
  assert.deepEqual(await counts(), before.map(n => n + 1))
  await budgetLimit(1n)
  assert.deepEqual(await decide(proposal.id, proposal.intentHash), approved)
  const recovered = await run('read', 'proposal_get', { proposalId: proposal.id })
  assert.deepEqual(FinanceCashStatementProposalSchema.parse(recovered.data).receipt, completed.receipt)
  const replay = await open()
  assert.deepEqual(z.object({ proposal: FinanceCashStatementProposalSchema }).parse(replay.data).proposal.receipt,
    completed.receipt)
  assert.deepEqual(await counts(), before.map(n => n + 1))
  assert.equal(await cash(command), statementId, 'fresh key for the same original uses the existing statement')
  assert.deepEqual((await counts()).slice(0, 3), before.slice(0, 3).map(n => n + 1))
  await readOriginal(statementId, combined, input.filename)

  for (const resourceType of ['finance_cash', 'finance_cash_recovery']) {
    const grant = await person('POST', '/api/v1/workflows/policy/rules', { resourceType, action: 'view',
      scope: 'team', scopeId: teamId, effect: 'allow', priority: 100,
      bindings: [{ actorType: 'user', actorId: recoveryPerson.userId }] })
    assert.equal(grant.status, 201, JSON.stringify(grant.body))
  }
  const successor = await connect(recoveryPerson.credential.token)
  const lookup = await run('read', 'operation_get', { mode: 'cash_operation', key: completed.receipt.key }, successor)
  assert.equal(lookup.error, false, JSON.stringify(lookup.data))
  assert.deepEqual(FinanceCashRecoveryResultSchema.parse(lookup.data).effect,
    { action: 'statementImport', target: { kind: 'statement', id: statementId } })

  const line = await prisma.financeCashStatementLine.findFirstOrThrow({ where: { statementId } })
  const match = await run('write', 'cash_save', { key: randomUUID(), command: { action: 'matchGroup', lineId: line.id,
    entryIds: [principal, fee.id], expectedEntryIds: [] } })
  const group = z.object({ proposal: FinanceCashBankMatchProposalSchema }).parse(match.data).proposal
  assert.deepEqual([...group.review.entries.map(entry => entry.amount)].sort(), ['-100.00', '-2.00'])
  const grouped = await decide(group.id, group.intentHash)
  assert.equal(grouped.status, 200, JSON.stringify(grouped.body))
  assert.deepEqual(await decide(group.id, group.intentHash), grouped)
  assert.equal(await prisma.financeCashBankMatchEvent.count({ where: { lineId: line.id } }), 1)
  const cashEntries = () => prisma.financeCashEntry.aggregate({
    where: { bookId: line.bookId }, _count: true, _sum: { amount: true },
  })
  const beforeLinks = await cashEntries()
  const setGroup = (entryIds: string[], expectedEntryIds: string[], key = randomUUID()) =>
    run('write', 'cash_save', { key, command: { action: 'matchGroup', lineId: line.id,
      entryIds, expectedEntryIds } })
  // Every group change waits for the person; a retry with the same key returns the same proposal.
  const approveGroup = async (entryIds: string[], expectedEntryIds: string[]) => {
    const key = randomUUID()
    const opened = await setGroup(entryIds, expectedEntryIds, key)
    const pending = z.object({ proposal: FinanceCashBankMatchProposalSchema }).parse(opened.data).proposal
    assert.equal(pending.status, 'pending')
    assert.deepEqual(await setGroup(entryIds, expectedEntryIds, key), opened)
    const decided = await decide(pending.id, pending.intentHash)
    assert.equal(decided.status, 200, JSON.stringify(decided.body))
  }
  const ids = [principal, fee.id]
  await approveGroup([], ids)
  assert.equal(await prisma.financeCashEntry.count({ where: { matchedLineId: line.id } }), 0)
  assert.equal((await setGroup(ids, ids)).error, true)
  await approveGroup(ids, [])
  assert.equal(await prisma.financeCashEntry.count({ where: { matchedLineId: line.id } }), 2)
  assert.deepEqual(await cashEntries(), beforeLinks)
  await cash({ action: 'statementClose', statementId, expectedRevision: 1 })
  assert.equal((await setGroup([], ids)).error, true)

  await budgetLimit(1_000_000n)
  const quiet = Buffer.from(header)
  const quietId = await cash({ action: 'statementImport', source: { ...input, filename: null, endDate: '2026-11-30',
    original: quiet.toString('base64') } })
  const nextQuietId = await cash({ action: 'statementImport', source: { ...input, filename: null, endDate: '2026-12-31',
    original: quiet.toString('base64') } })
  assert.notEqual(quietId, nextQuietId)
  assert.equal(await prisma.financeCashStatementLine.count({ where: { statementId: quietId } }), 0)
  await cash({ action: 'statementCorrect', statementId: quietId, expectedRevision: 1,
    endDate: '2026-12-01', closingAmount: '398.00', reason: 'Printed cutoff' })
  await readOriginal(quietId, quiet, 'statement.csv')
  const detail = await person('GET', cashPath + '?area=reconciliation&statementView=statements&statementId=' + quietId)
  assert.equal(FinanceCashPageSchema.parse(detail.body?.data).rows[0]?.statement?.filename, 'statement.csv')

  const sibling = await connect(f.tokens.sibling)
  assert.equal((await run('read', 'receipt_get', { mode: 'file', kind: 'statement', recordId: publishedId }, sibling)).error, true)
  const view = await prisma.policyRule.findFirstOrThrow({ where: { scopeId: teamId, resourceType: 'finance_cash',
    action: 'view', bindings: { some: { actorId: userId } } } })
  const originalStream = files.openStream.bind(files)
  const intercepted = t.mock.method(files, 'openStream', async (...args: Parameters<typeof originalStream>) => {
    const stored = await originalStream(...args)
    await prisma.policyRule.update({ where: { id: view.id }, data: { effect: 'deny' } })
    return stored
  })
  try {
    const withdrawn = await download(publishedId)
    assert.equal(withdrawn.status, 403)
    assert.doesNotMatch(await withdrawn.text(), /Printed, original/)
    assert.equal(intercepted.mock.callCount(), 1)
    assert.equal((await run('read', 'receipt_get', { mode: 'file', kind: 'statement', recordId: publishedId })).error, true)
  } finally { await prisma.policyRule.update({ where: { id: view.id }, data: { effect: 'allow' } }) }
})
