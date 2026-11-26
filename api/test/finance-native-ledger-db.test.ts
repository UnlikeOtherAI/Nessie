import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Client } from 'pg'
import type { FinanceDraftContent } from '@nessie/schemas'
import { createFinanceDraftFixture, draftEntered } from './finance-drafts-fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { nativeReadIssuer, nativeReadCommercialContent, nativeReadIssueEvidence, nativeReadCorrectionInput,
  nativeReadCreditEvidence, persistNativeReadEvidence, assertNativeReadAmounts } from './finance-native-read-evidence.fixture.js'
import type { FinanceNativeDocumentEvidence } from '@nessie/schemas/finance-native-operations'

// Raw DML below probes storage invariants only. It is not an authenticated Finance writer.
const dbTest = financeNamespaceDbAvailable ? test : test.skip
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const state = (code: string) => (error: unknown) => error instanceof Error && 'code' in error && error.code === code
const tx = async <T>(client: Client, work: () => Promise<T>): Promise<T> => {
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
  try { const value = await work(); await client.query('COMMIT'); return value }
  catch (error) { await client.query('ROLLBACK'); throw error }
}
const expectTransactionRefusal = async (t: TestContext, client: Client, ledgerId: string,
  work: () => Promise<unknown>) => {
  let refusal: unknown
  try { await work() } catch (error) { refusal = error }
  if (!refusal) {
    // Preserve an unexpectedly admitted pair as committed synthetic evidence, matching the original reproducer.
    await client.query('COMMIT')
    const admitted = (await client.query('SELECT o.*,e.sequence FROM finance_native_operations o ' +
      'JOIN finance_native_events e ON e.operation_id=o.id WHERE o.ledger_id=$1 ORDER BY e.sequence', [ledgerId])).rows
    t.diagnostic('Retained transaction regression evidence: ' + JSON.stringify({ ledgerId, admitted }))
    assert.fail('a second native action was admitted in one top-level transaction')
  }
  assert.ok(state('23514')(refusal) && refusal instanceof Error
    && /one native action per ledger transaction/.test(refusal.message), 'the transaction guard must refuse at INSERT')
}
const fixture = async (t: TestContext) => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
  await client.connect(); t.after(async () => { await client.query('ROLLBACK'); await client.end() })
  await client.query("SET timezone='UTC'; SET lock_timeout='3s'; SET statement_timeout='8s'")
  const ledgerId = randomUUID(); const issuerId = randomUUID()
  const issuer = nativeReadIssuer({ organizationId: f.org.id, teamId: f.team.id, issuerId, configurationVersion: 1 })
  const { configuration, commercialProfile, policies } = issuer
  await tx(client, async () => {
    await client.query('INSERT INTO finance_native_ledgers(id,organization_id,team_id) VALUES($1,$2,$3)',
      [ledgerId, f.org.id, f.team.id])
    await client.query('INSERT INTO finance_native_issuers(id,ledger_id) VALUES($1,$2)', [issuerId, ledgerId])
  })
  const writeAction = async (name: string, resultId: string, work: (operationId: string) => Promise<void>,
    key = randomUUID(), inputHash = hash({ name, resultId })) => {
    // All callers lock before rows; issue additionally takes the pre-existing draft-team lock first.
    if (name === 'invoice.issue') await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      ['finance-drafts:' + f.org.id + ':' + f.team.id])
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['finance-native:' + ledgerId])
    const id = randomUUID()
    await client.query('INSERT INTO finance_native_operations(id,ledger_id,key,contract_version,input_hash,' +
      'human_subject,action,result_id) VALUES($1,$2,$3,1,$4,$5,$6,$7)',
    [id, ledgerId, key, inputHash, f.state.actor.actionContext.uoaIdentity!.subject, name, resultId])
    await work(id)
    await client.query('INSERT INTO finance_native_events(ledger_id,sequence,operation_id,kind,entity_id,effective_at)' +
      " VALUES($1,0,$2,$3,$4,'1970-01-01')", [ledgerId, id, name, resultId])
    return { id, key, inputHash }
  }
  const action: typeof writeAction = (...args) => tx(client, () => writeAction(...args))
  await action('issuer.configure', issuerId, async operationId => {
    await client.query('INSERT INTO finance_native_issuer_versions(ledger_id,issuer_id,version,configuration,' +
      'configuration_hash,commercial_profile,operation_id) VALUES($1,$2,1,$3,$4,$5,$6)',
    [ledgerId, issuerId, configuration, hash({ configuration, commercialProfile }), commercialProfile, operationId])
  })
  const createSeries = async (kind: string) => {
    const id = randomUUID()
    await action('series.create', id, async operationId => {
      await client.query('INSERT INTO finance_native_series(id,ledger_id,issuer_id,kind,prefix,first_number,' +
        'next_number,numbering_policy,operation_id) VALUES($1,$2,$3,$4,$5,1,1,$6,$7)',
      [id, ledgerId, issuerId, kind, kind === 'invoice' ? 'I/' : 'C/', policies.numbering, operationId])
    }); return id
  }
  const invoiceSeries = await createSeries('invoice'); const creditSeries = await createSeries('credit')
  const content = (price = '100', recordId = 'record-1') =>
    nativeReadCommercialContent(f.content(recordId, price), '2026-11-08')
  const draft = async (price = '100', recordId = 'record-1') => {
    const request = { ...f.request(recordId, price), content: content(price, recordId) }
    await f.drafts.save(f.state.actor, request); return request
  }
  const document = async (kind: 'invoice' | 'credit', input: FinanceDraftContent,
    amounts: [string, string, string], source: { draftId: string; revision: number } | { invoiceId: string },
    key = randomUUID(), original?: { id: string; evidence: FinanceNativeDocumentEvidence },
    storageNegative = false) => {
    const id = randomUUID(); const [netAmount, taxAmount, grossAmount] = amounts
    let evidence!: FinanceNativeDocumentEvidence
    const receipt = await action(kind + '.issue', id, async operationId => {
      const calculation = storageNegative ? { policyVersion: 'finance-line-half-up-v1',
        currencyCatalogueVersion: 'finance-currencies-v1', currency: 'GBP', precision: 2, netAmount, taxAmount, grossAmount,
        lines: [{ lineId: 'line-1', netAmount, grossAmount, taxComponents: [{ componentId: 'tax', amount: taxAmount }] }] }
        : assertNativeReadAmounts(evidence = original ? nativeReadCreditEvidence(await nativeReadCorrectionInput(client,
          ledgerId, original, operationId, f.state.actor.actor.actorId, creditSeries, netAmount),
        id, original.evidence)
          : nativeReadIssueEvidence(issuer, input, id, operationId, f.state.actor.actor.actorId, invoiceSeries),
        amounts)
      await client.query('INSERT INTO finance_native_documents(id,ledger_id,issuer_id,issuer_version,kind,series_id,' +
        'source_draft_id,source_draft_revision,original_invoice_id,reason,debtor_binding_id,economic_debtor,issue_date,' +
        'due_date,currency,net_amount,tax_amount,gross_amount,content,calculation,policies,evidence_hash,operation_id)' +
        ' VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,\'GBP\',$14,$15,$16,$17,$18,$19,$20,$21)',
      [id, ledgerId, issuerId, kind, kind === 'invoice' ? invoiceSeries : creditSeries,
        'draftId' in source ? source.draftId : null, 'revision' in source ? source.revision : null,
        'invoiceId' in source ? source.invoiceId : null, kind === 'credit' ? 'Recorded correction' : null,
        input.billTo.reference.authorityBindingId, input.billTo.reference, input.issueDate!.value,
        input.dueDate?.value ?? null, netAmount, taxAmount, grossAmount, input, calculation, policies,
        storageNegative ? hash({ input, calculation }) : evidence.evidenceHash, operationId])
      for (const [part, component, amount] of [['net', '', netAmount], ['tax', 'tax', taxAmount]])
        await client.query('INSERT INTO finance_native_document_components(ledger_id,document_id,line_id,kind,' +
          'component_id,amount) VALUES($1,$2,\'line-1\',$3,$4,$5)', [ledgerId, id, part, component, amount])
      await client.query('INSERT INTO finance_native_associations(id,ledger_id,document_id,revision,binding_id,' +
        'client,reason,operation_id) VALUES($1,$2,$3,1,$4,$5,\'Issued association\',$6)',
      [randomUUID(), ledgerId, id, input.billTo.reference.authorityBindingId, input.billTo.reference, operationId])
      if (storageNegative) {
        // A deliberately invalid low-level probe gets no fabricated accepted country result or legal evidence.
        await client.query('SELECT finance_native_validate_capacity($1)', [ledgerId])
        assert.fail('Invalid raw correction unexpectedly passed the storage capacity/rounding guard')
      }
      await persistNativeReadEvidence(client, ledgerId, evidence)
    }, key)
    return { id, receipt, content: input, evidence }
  }
  const invoice = async (amounts: [string, string, string] = ['100.00', '20.00', '120.00'], recordId = 'record-1') => {
    const request = await draft(amounts[0], recordId)
    return { ...await document('invoice', request.content, amounts, { draftId: request.draftId, revision: 1 }), request }
  }
  const credit = (original: Awaited<ReturnType<typeof invoice>>, amounts: [string, string, string]) =>
    document('credit', { ...original.content, lines: content(amounts[0]).lines }, amounts,
      { invoiceId: original.id }, randomUUID(), original)
  const invalidCredit = (original: Awaited<ReturnType<typeof invoice>>, amounts: [string, string, string]) =>
    document('credit', { ...original.content, lines: content(amounts[0]).lines }, amounts,
      { invoiceId: original.id }, randomUUID(), original, true)
  const writeSettlement = async (amount = '150', recordId = 'record-1') => {
    const id = randomUUID(); const sourceKey = randomUUID()
    await writeAction('settlement.record', id, async op => {
      await client.query('INSERT INTO finance_native_settlements(id,ledger_id,issuer_id,issuer_version,debtor_binding_id,' +
        'economic_debtor,payer,currency,amount,received_date,source_key,evidence,operation_id)' +
        ' VALUES($1,$2,$3,1,$4,$5,$6,\'GBP\',$7,\'2026-11-08\',$8,$9,$10)',
      [id, ledgerId, issuerId, f.reference.authorityBindingId, { ...f.reference, nativeRecordId: recordId },
        { reference: null, description: 'Independent third-party remitter' }, amount, sourceKey,
        { kind: 'manual', sourceKey, reference: 'Receipt evidence', attachmentId: null }, op])
    }); return id
  }
  const settlement = (amount = '150', recordId = 'record-1') =>
    tx(client, () => writeSettlement(amount, recordId))
  const allocate = (invoiceId: string, sourceId: string, amount: string, kind = 'settlement') => {
    const id = randomUUID()
    return action('allocation.create', id, async op => {
      await client.query('INSERT INTO finance_native_allocations(id,ledger_id,settlement_id,credit_id,invoice_id,' +
        'currency,amount,effective_date,operation_id) VALUES($1,$2,$3,$4,$5,\'GBP\',$6,\'2026-11-08\',$7)',
      [id, ledgerId, kind === 'settlement' ? sourceId : null, kind === 'credit' ? sourceId : null, invoiceId, amount, op])
    }).then(receipt => ({ id, receipt }))
  }
  const reverse = (allocationId: string) => {
    const id = randomUUID()
    return action('allocation.reverse', id, async op => {
      await client.query('INSERT INTO finance_native_allocation_reversals(id,ledger_id,allocation_id,' +
        'effective_date,reason,operation_id) VALUES($1,$2,$3,\'2026-11-08\',\'Correct misallocation\',$4)',
      [id, ledgerId, allocationId, op])
    })
  }
  const refund = (sourceId: string, amount: string, kind = 'settlement') => {
    const id = randomUUID(); const sourceKey = randomUUID()
    return action('refund.record', id, async op => {
      await client.query('INSERT INTO finance_native_refunds(id,ledger_id,settlement_id,credit_id,currency,amount,' +
        'refunded_date,source_key,evidence,operation_id) VALUES($1,$2,$3,$4,\'GBP\',$5,\'2026-11-08\',$6,$7,$8)',
      [id, ledgerId, kind === 'settlement' ? sourceId : null, kind === 'credit' ? sourceId : null, amount, sourceKey,
        { kind: 'manual', sourceKey, reference: 'Observed refund', attachmentId: null }, op])
    })
  }
  const outstanding = async (id: string) => (await client.query<{ due: string }>(
    'SELECT (d.gross_amount-coalesce(sum(a.amount),0))::text due FROM finance_native_documents d LEFT JOIN ' +
    'finance_native_allocations a ON a.invoice_id=d.id AND NOT EXISTS(SELECT 1 FROM ' +
    'finance_native_allocation_reversals r WHERE r.allocation_id=a.id) WHERE d.id=$1 GROUP BY d.id', [id])).rows[0]!.due
  return { f, client, ledgerId, issuerId, invoiceSeries, action, writeAction, draft, document, invoice, credit,
    settlement, writeSettlement, allocate, reverse, refund, outstanding, invalidCredit, policies }
}

dbTest('native namespace and composite FKs refuse foreign scope and missing sources', async t => {
  const n = await fixture(t)
  await assert.rejects(n.client.query('INSERT INTO finance_native_ledgers(id,organization_id,team_id)' +
    ' VALUES($1,$2,$3)', [randomUUID(), randomUUID(), n.f.team.id]), state('23514'))
  const invoice = await n.invoice()
  await assert.rejects(n.allocate(invoice.id, randomUUID(), '1'), state('23503'))
  const other = await fixture(t); const foreignReceipt = await other.settlement()
  await assert.rejects(n.allocate(invoice.id, foreignReceipt, '1'), state('23503'))
  await assert.rejects(n.action('association.remap', randomUUID(), async () => {}), state('23514'))
  const before = await n.client.query('SELECT * FROM finance_native_documents WHERE id=$1', [invoice.id])
  const remapId = randomUUID()
  await assert.rejects(n.action('association.remap', remapId, async op => {
    await n.client.query('INSERT INTO finance_native_associations(id,ledger_id,document_id,revision,binding_id,client,' +
      'reason,operation_id) VALUES($1,$2,$3,2,$4,$5,\'Wrong team\',$6)',
    [remapId, n.ledgerId, invoice.id, n.f.reference.authorityBindingId,
      { ...n.f.reference, teamId: n.f.sibling.id }, op])
  }), state('23514'))
  assert.deepEqual((await n.client.query('SELECT * FROM finance_native_documents WHERE id=$1', [invoice.id])).rows, before.rows)
})

dbTest('receipt collisions retain original hash/event and eventless effects roll back', async t => {
  const n = await fixture(t); const issued = await n.invoice(); const receipt = issued.receipt
  const read = () => n.client.query('SELECT o.*,e.sequence,e.known_at FROM finance_native_operations o JOIN ' +
    'finance_native_events e ON e.operation_id=o.id WHERE o.ledger_id=$1 AND o.key=$2', [n.ledgerId, receipt.key])
  const before = (await read()).rows
  for (const inputHash of [receipt.inputHash, 'b'.repeat(64)]) await assert.rejects(
    n.action('invoice.issue', issued.id, async () => {}, receipt.key, inputHash), state('23505'))
  assert.deepEqual((await read()).rows, before, 'recovery reads the original committed receipt without a new event')
  await assert.rejects(tx(n.client, async () => {
    await n.client.query('INSERT INTO finance_native_operations(id,ledger_id,key,contract_version,input_hash,' +
      'human_subject,action,result_id) VALUES($1,$2,$3,1,$4,\'subject\',\'allocation.create\',$5)',
    [randomUUID(), n.ledgerId, randomUUID(), 'c'.repeat(64), randomUUID()])
  }), state('23514'))
})

dbTest('document/number/component history is immutable and repeat draft issue across revisions consumes no number', async t => {
  const n = await fixture(t); const original = await n.invoice()
  const before = (await n.client.query('SELECT * FROM finance_native_series WHERE id=$1', [n.invoiceSeries])).rows
  for (const sql of ['UPDATE finance_native_documents SET gross_amount=121 WHERE id=$1',
    'DELETE FROM finance_native_documents WHERE id=$1',
    'UPDATE finance_native_document_components SET amount=amount WHERE document_id=$1',
    'DELETE FROM finance_native_associations WHERE document_id=$1'])
    await assert.rejects(n.client.query(sql, [original.id]), state('P0001'))
  await assert.rejects(n.document('invoice', original.content, ['100', '20', '120'],
    { draftId: original.request.draftId, revision: 1 }), state('23505'))
  const changedContent = { ...original.content, terms: draftEntered('Changed after original issue') }
  await n.f.drafts.save(n.f.state.actor, { ...original.request, key: randomUUID(), expectedRevision: 1,
    content: changedContent })
  await assert.rejects(n.document('invoice', changedContent, ['100', '20', '120'],
    { draftId: original.request.draftId, revision: 2 }), state('23505'))
  await assert.rejects(n.client.query('UPDATE finance_native_series SET next_number=next_number+1 WHERE id=$1',
    [n.invoiceSeries]), state('23514'))
  assert.deepEqual((await n.client.query('SELECT * FROM finance_native_series WHERE id=$1', [n.invoiceSeries])).rows, before)
})

dbTest('positive allocations conserve source/destination; exact reversal reopens both without erasure', async t => {
  const n = await fixture(t); const invoice = await n.invoice(); const receipt = await n.settlement('150')
  await assert.rejects(n.allocate(invoice.id, receipt, '0'), state('23514'))
  await assert.rejects(n.allocate(invoice.id, receipt, '-1'), state('23514'))
  const allocation = await n.allocate(invoice.id, receipt, '120')
  assert.equal(await n.outstanding(invoice.id), '0.000')
  await assert.rejects(n.allocate(invoice.id, receipt, '0.01'), state('23514'))
  await n.refund(receipt, '30'); await assert.rejects(n.refund(receipt, '0.01'), state('23514'))
  await n.reverse(allocation.id); assert.equal(await n.outstanding(invoice.id), '120.000')
  await assert.rejects(n.reverse(allocation.id), state('23505'))
  await n.allocate(invoice.id, receipt, '120')
  assert.equal(await n.outstanding(invoice.id), '0.000')
  const secondInvoice = await n.invoice()
  await assert.rejects(n.allocate(secondInvoice.id, receipt, '1'), state('23514'))
  assert.equal((await n.client.query('SELECT count(*)::int n FROM finance_native_allocations WHERE ledger_id=$1',
    [n.ledgerId])).rows[0].n, 2, 'original allocation evidence survives reversal')
})

dbTest('linked full credit keeps paid cash and refund separate; allocation reversal never restores correction capacity', async t => {
  const n = await fixture(t); const invoice = await n.invoice(); const payment = await n.settlement('50')
  await n.allocate(invoice.id, payment, '50')
  const credit = await n.credit(invoice, ['100', '20', '120'])
  const allocated = await n.allocate(invoice.id, credit.id, '70', 'credit')
  await n.refund(credit.id, '50', 'credit')
  assert.equal(await n.outstanding(invoice.id), '0.000')
  await assert.rejects(n.invalidCredit(invoice, ['0.01', '0', '0.01']), state('23514'))
  await n.reverse(allocated.id); assert.equal(await n.outstanding(invoice.id), '70.000')
  await assert.rejects(n.invalidCredit(invoice, ['0.01', '0', '0.01']), state('23514'))
  await n.allocate(invoice.id, credit.id, '70', 'credit')
})

dbTest('cumulative original-line tax rounding rejects drift and consumes exact supported remaining components', async t => {
  const n = await fixture(t); const invoice = await n.invoice(['0.15', '0.03', '0.18'])
  await n.credit(invoice, ['0.05', '0.01', '0.06'])
  await assert.rejects(n.invalidCredit(invoice, ['0.05', '0.00', '0.05']), error =>
    state('23514')(error) && error instanceof Error && /cumulative credit rounding conservation/.test(error.message))
  await n.credit(invoice, ['0.05', '0.01', '0.06'])
  await n.credit(invoice, ['0.05', '0.01', '0.06'])
  await assert.rejects(n.invalidCredit(invoice, ['0.01', '0.00', '0.01']), state('23514'))
  assert.equal((await n.client.query('SELECT sum(gross_amount)::text total FROM finance_native_documents ' +
    'WHERE original_invoice_id=$1', [invoice.id])).rows[0].total, '0.180')
})

dbTest('reviewed CRM association remap cannot transfer credit or third-party receipt to a different debtor', async t => {
  const n = await fixture(t); const a = await n.invoice(); const b = await n.invoice(undefined, 'record-2')
  const credit = await n.credit(a, ['16.67', '3.33', '20']); const payment = await n.settlement('50')
  const id = randomUUID()
  await n.action('association.remap', id, async op => {
    await n.client.query('INSERT INTO finance_native_associations(id,ledger_id,document_id,revision,binding_id,client,' +
      'reason,operation_id) VALUES($1,$2,$3,2,$4,$5,\'Reviewed association only\',$6)',
    [id, n.ledgerId, a.id, n.f.reference.authorityBindingId, { ...n.f.reference, nativeRecordId: 'record-2' }, op])
  })
  await assert.rejects(n.allocate(b.id, credit.id, '20', 'credit'), state('23514'))
  await assert.rejects(n.allocate(b.id, payment, '50'), state('23514'))
  await n.allocate(a.id, credit.id, '20', 'credit'); await n.allocate(a.id, payment, '50')
  assert.equal(await n.outstanding(a.id), '50.000'); assert.equal(await n.outstanding(b.id), '120.000')
})

dbTest('ledger watermark is ordered, server-known time differs from backdated effective time, events refuse edits', async t => {
  const n = await fixture(t); await n.invoice()
  const events = (await n.client.query('SELECT * FROM finance_native_events WHERE ledger_id=$1 ORDER BY sequence',
    [n.ledgerId])).rows
  assert.deepEqual(events.map(row => row.sequence), ['1', '2', '3', '4'])
  assert.equal(events[3].effective_at.toISOString(), '2026-11-08T00:00:00.000Z')
  assert.ok(events[3].known_at.getTime() >= events[0].known_at.getTime())
  for (const sql of ['UPDATE finance_native_events SET entity_id=entity_id WHERE ledger_id=$1',
    'DELETE FROM finance_native_operations WHERE ledger_id=$1'])
    await assert.rejects(n.client.query(sql, [n.ledgerId]), state('P0001'))
})


dbTest('a replica that touches rows before acquiring the busy ledger lock refuses and can retry after release', async t => {
  const n = await fixture(t)
  const replica = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
  await replica.connect(); t.after(() => replica.end())
  const insert = () => tx(replica, async () => {
    await replica.query('INSERT INTO finance_native_operations(id,ledger_id,key,contract_version,input_hash,' +
      'human_subject,action,result_id) VALUES($1,$2,$3,1,$4,\'subject\',\'allocation.create\',$5)',
    [randomUUID(), n.ledgerId, randomUUID(), 'd'.repeat(64), randomUUID()])
  })
  await n.client.query('BEGIN')
  try {
    await n.client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['finance-native:' + n.ledgerId])
    await assert.rejects(insert(), state('55P03'))
  } finally { await n.client.query('ROLLBACK') }
  await assert.rejects(insert(), state('23514'), 'retry reaches deferred receipt completeness after the lock is free')
})


dbTest('released savepoints cannot admit a second complete action in one ledger transaction', async t => {
  const n = await fixture(t)
  const series = async () => {
    const id = randomUUID()
    return n.writeAction('series.create', id, async operationId => {
      await n.client.query('INSERT INTO finance_native_series(id,ledger_id,issuer_id,kind,prefix,first_number,' +
        'next_number,numbering_policy,operation_id) VALUES($1,$2,$3,\'invoice\',$4,1,1,$5,$6)',
      [id, n.ledgerId, n.issuerId, 'SP/' + id.slice(0, 8).toUpperCase(), n.policies.numbering, operationId])
    })
  }
  const read = () => n.client.query('SELECT o.id,o.action,o.result_id,o.writer_transaction_id,o.xmin::text insert_transaction,' +
    'pg_current_xact_id()::text outer_transaction,e.sequence,e.entity_id FROM finance_native_operations o ' +
    'JOIN finance_native_events e ON e.operation_id=o.id WHERE o.ledger_id=$1 ORDER BY e.sequence', [n.ledgerId])
  await n.client.query('BEGIN')
  try {
    await n.client.query('SAVEPOINT first_action')
    const first = await series()
    await n.client.query('RELEASE SAVEPOINT first_action')
    const before = (await read()).rows
    const original = before.find(row => row.id === first.id)
    assert.ok(original)
    assert.notEqual(original.insert_transaction, original.outer_transaction, 'the first receipt has a child xmin')
    assert.equal(original.writer_transaction_id, original.outer_transaction, 'the server records the top-level transaction')
    await n.client.query('SAVEPOINT second_action')
    let refusal: unknown
    try { await series() } catch (error) { refusal = error }
    if (!refusal) {
      const admitted = (await read()).rows
      await n.client.query('RELEASE SAVEPOINT second_action')
      await n.client.query('COMMIT')
      t.diagnostic('Retained savepoint regression evidence: ' + JSON.stringify({ ledgerId: n.ledgerId, admitted }))
      assert.fail('a second complete native action was committed in the same outer transaction')
    }
    assert.ok(state('23514')(refusal), 'the second action must hit the native transaction guard')
    await n.client.query('ROLLBACK TO SAVEPOINT second_action')
    await n.client.query('RELEASE SAVEPOINT second_action')
    assert.deepEqual((await read()).rows, before, 'the first immutable receipt and event survive refusal')
    await n.client.query('COMMIT')
    await tx(n.client, series) // A new top-level transaction may accept its own complete action.
  } finally { await n.client.query('ROLLBACK') }
})

// These are raw transaction-identity probes, not authority admission or a second mutation kernel.
for (const nested of [false, true]) dbTest((nested ? 'nested' : 'ordinary') +
  ' two-action transaction refuses without losing the first receipt, then a new transaction succeeds', async t => {
  const n = await fixture(t)
  const series = async () => {
    const id = randomUUID()
    return n.writeAction('series.create', id, async operationId => {
      await n.client.query('INSERT INTO finance_native_series(id,ledger_id,issuer_id,kind,prefix,first_number,' +
        "next_number,numbering_policy,operation_id) VALUES($1,$2,$3,'invoice',$4,1,1,$5,$6)",
      [id, n.ledgerId, n.issuerId, 'TX/' + id.slice(0, 8).toUpperCase(), n.policies.numbering, operationId])
    })
  }
  const read = () => n.client.query('SELECT o.*,e.sequence,e.entity_id,e.known_at FROM finance_native_operations o ' +
    'JOIN finance_native_events e ON e.operation_id=o.id WHERE o.ledger_id=$1 ORDER BY e.sequence', [n.ledgerId])
  await n.client.query('BEGIN')
  try {
    if (nested) await n.client.query('SAVEPOINT enclosing; SAVEPOINT first_action')
    const first = await series()
    if (nested) await n.client.query('RELEASE SAVEPOINT first_action')
    const before = (await read()).rows
    const outer = (await n.client.query('SELECT pg_current_xact_id()::text id')).rows[0].id
    assert.equal(before.find(row => row.id === first.id)?.writer_transaction_id, outer)
    await n.client.query('SAVEPOINT rejected_action')
    await expectTransactionRefusal(t, n.client, n.ledgerId, nested ? series : () => n.writeSettlement('1'))
    await n.client.query('ROLLBACK TO SAVEPOINT rejected_action; RELEASE SAVEPOINT rejected_action')
    assert.deepEqual((await read()).rows, before)
    if (nested) await n.client.query('RELEASE SAVEPOINT enclosing')
    await n.client.query('COMMIT')
    assert.deepEqual((await read()).rows, before, 'the committed first receipt/event remain byte-for-byte')
    const next = await tx(n.client, series)
    const after = (await read()).rows
    assert.equal(after.length, before.length + 1)
    assert.notEqual(after.find(row => row.id === next.id)?.writer_transaction_id, outer)
    assert.deepEqual(after.filter(row => row.id !== next.id), before)
  } finally { await n.client.query('ROLLBACK') }
})

dbTest('rolled-back savepoint consumes no action slot or event; retained action still fences the transaction', async t => {
  const n = await fixture(t)
  const read = () => n.client.query('SELECT o.*,e.sequence FROM finance_native_operations o ' +
    'JOIN finance_native_events e ON e.operation_id=o.id WHERE o.ledger_id=$1 ORDER BY e.sequence', [n.ledgerId])
  const before = (await read()).rows
  const create = async () => {
    const id = randomUUID()
    return n.writeAction('series.create', id, async op => {
      await n.client.query('INSERT INTO finance_native_series(id,ledger_id,issuer_id,kind,prefix,first_number,' +
        "next_number,numbering_policy,operation_id) VALUES($1,$2,$3,'invoice',$4,1,1,$5,$6)",
      [id, n.ledgerId, n.issuerId, 'RB/' + id.slice(0, 8).toUpperCase(), n.policies.numbering, op])
    })
  }
  await n.client.query('BEGIN; SAVEPOINT discarded_action')
  try {
    const discarded = await create()
    await n.client.query('ROLLBACK TO SAVEPOINT discarded_action; RELEASE SAVEPOINT discarded_action')
    assert.deepEqual((await read()).rows, before)
    assert.equal((await n.client.query('SELECT count(*)::int n FROM finance_native_series WHERE operation_id=$1',
      [discarded.id])).rows[0].n, 0)
    const retained = await create()
    const retainedRows = (await read()).rows
    await n.client.query('SAVEPOINT refused_action')
    await expectTransactionRefusal(t, n.client, n.ledgerId, create)
    await n.client.query('ROLLBACK TO SAVEPOINT refused_action; RELEASE SAVEPOINT refused_action; COMMIT')
    assert.deepEqual((await read()).rows, retainedRows)
    assert.equal(retainedRows.at(-1)?.id, retained.id)
    assert.equal(BigInt(retainedRows.at(-1)!.sequence), BigInt(before.at(-1)!.sequence) + 1n)
    await tx(n.client, create)
  } finally { await n.client.query('ROLLBACK') }
})

dbTest('spoofed transaction IDs fail at INSERT before deferred receipt validation; original history survives', async t => {
  const n = await fixture(t)
  const read = () => n.client.query('SELECT o.*,e.sequence FROM finance_native_operations o ' +
    'JOIN finance_native_events e ON e.operation_id=o.id WHERE o.ledger_id=$1 ORDER BY e.sequence', [n.ledgerId])
  const before = (await read()).rows
  const previousTransaction = before[0].writer_transaction_id
  await n.client.query('BEGIN')
  try {
    const outer = (await n.client.query('SELECT pg_current_xact_id()::text id')).rows[0].id
    for (const spoof of [previousTransaction, (BigInt(outer) + 1n).toString(), 'caller-transaction']) {
      await n.client.query('SAVEPOINT spoof')
      await assert.rejects(n.client.query('INSERT INTO finance_native_operations(id,ledger_id,key,contract_version,' +
        'input_hash,human_subject,action,result_id,writer_transaction_id) ' +
        "VALUES($1,$2,$3,1,$4,'synthetic-subject','series.create',$5,$6)",
      [randomUUID(), n.ledgerId, randomUUID(), 'e'.repeat(64), randomUUID(), spoof]), error =>
        state('23514')(error) && error instanceof Error && /transaction identity must be server-derived/.test(error.message))
      await n.client.query('ROLLBACK TO SAVEPOINT spoof; RELEASE SAVEPOINT spoof')
    }
    assert.deepEqual((await read()).rows, before)
    await n.client.query('COMMIT')
    await n.settlement('1')
    assert.deepEqual((await read()).rows.slice(0, -1), before)
  } finally { await n.client.query('ROLLBACK') }
})
