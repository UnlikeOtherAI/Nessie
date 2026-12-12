import { createHash, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { FinanceDraftContentSchema } from '@nessie/schemas'
import { Client } from 'pg'
import { financeFixtureFiles, financeFixtureLifecycle } from './finance-native-fixture-files.js'
import { prepareNumberedFinanceInvoice } from '../src/services/finance-native-issue/index.js'
import { prepareNumberedFinanceCredit, readFinanceNativeCreditReview } from '../src/services/finance-native-credit/index.js'
import { financeNativeHash } from '../src/services/finance-native-core/index.js'
import { storedLegalDocumentEvidence } from '../src/services/finance-native-legal/storage.js'
import { finalizeFixtureInvoice } from './finance-native-custody.fixture.js'
import { nativeReadIssuer, nativeReadCommercialContent, assertNativeReadAmounts } from './finance-native-read-evidence.fixture.js'
import { createFinanceDraftFixture } from './finance-drafts-fixture.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { createFinanceNativeReadService } from '../src/services/finance-native-read/index.js'

export const nativeReadDbAvailable = Boolean(process.env.DATABASE_URL
  && new URL(process.env.DATABASE_URL).pathname.includes('clients_finance'))
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
type Amounts = [string, string, string]
/** Number and finalize documents through the same selected-team services the reader consumes. */
export async function nativeReadFixture(t: TestContext, registered = true,
  options: Parameters<typeof createFinanceDraftFixture>[0] = {}, country: 'GB' | 'CZ' = 'GB') {
  const f = await createFinanceDraftFixture(options); t.after(f.close)
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
  await client.connect(); t.after(async () => { await client.query('ROLLBACK'); await client.end() })
  await client.query("SET timezone='UTC'; SET lock_timeout='3s'; SET statement_timeout='8s'")
  const ledgerId = randomUUID(), issuerId = randomUUID()
  const issuer = nativeReadIssuer({ organizationId: f.org.id, teamId: f.team.id, issuerId,
    configurationVersion: 1 }, registered, country)
  const { configuration, commercialProfile, policies } = issuer
  const transaction = async <T>(work: () => Promise<T>): Promise<T> => {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    try { const value = await work(); await client.query('COMMIT'); return value }
    catch (error) { await client.query('ROLLBACK'); throw error }
  }
  await transaction(async () => {
    await client.query('INSERT INTO finance_native_ledgers(id,organization_id,team_id) VALUES($1,$2,$3)',
      [ledgerId, f.org.id, f.team.id])
    await client.query('INSERT INTO finance_native_issuers(id,ledger_id) VALUES($1,$2)', [issuerId, ledgerId])
  })
  const action = async (name: string, resultId: string, work: (operationId: string) => Promise<void>) => {
    const id = randomUUID(), key = randomUUID(), inputHash = hash({ name, resultId })
    await transaction(async () => {
      if (name === 'invoice.prepare' || name === 'invoice.issue') await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        ['finance-drafts:' + f.org.id + ':' + f.team.id])
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['finance-native:' + ledgerId])
      await client.query('INSERT INTO finance_native_operations(id,ledger_id,key,contract_version,input_hash,' +
        "human_subject,action,result_id) VALUES($1,$2,$3,1,$4,$5,$6,$7)",
      [id, ledgerId, key, inputHash, f.state.actor.actionContext.uoaIdentity!.subject, name, resultId])
      await work(id)
      await client.query('INSERT INTO finance_native_events(ledger_id,sequence,operation_id,kind,entity_id,effective_at)' +
        " VALUES($1,0,$2,$3,$4,'1970-01-01')", [ledgerId, id, name, resultId])
    })
    const event = (await client.query<{ sequence: string; known_at: Date; effective_at: Date }>(
      'SELECT sequence,known_at,effective_at FROM finance_native_events WHERE ledger_id=$1 AND operation_id=$2',
      [ledgerId, id])).rows[0]!
    return { id, key, inputHash, sequence: event.sequence, knownAt: event.known_at.toISOString(),
      effectiveAt: event.effective_at.toISOString() }
  }
  await action('issuer.configure', issuerId, async op => {
    await client.query('INSERT INTO finance_native_issuer_versions(ledger_id,issuer_id,version,configuration,' +
      "configuration_hash,commercial_profile,operation_id) VALUES($1,$2,1,$3,$4,$5,$6)",
    [ledgerId, issuerId, configuration, financeNativeHash(configuration), commercialProfile, op])
  })
  const series = async (kind: string) => {
    const id = randomUUID()
    await action('series.create', id, async op => {
      await client.query('INSERT INTO finance_native_series(id,ledger_id,issuer_id,kind,prefix,first_number,' +
        "next_number,numbering_policy,operation_id) VALUES($1,$2,$3,$4,$5,1,1,$6,$7)",
      [id, ledgerId, issuerId, kind, kind === 'invoice' ? 'I/' : 'C/', policies.numbering, op])
    }); return id
  }
  const invoiceSeries = await series('invoice'), creditSeries = await series('credit')
  const fixtureFiles = await financeFixtureFiles(f.prisma)
  const { files } = fixtureFiles
  t.after(fixtureFiles.close)
  const lifecycle = financeFixtureLifecycle(f.serviceDeps, files)
  const actor = f.state.actor
  const runtime = { crm: f.serviceDeps, files }
  const document = async (kind: 'invoice' | 'credit', input: unknown, amounts: Amounts, availabilityOccurredAt?: string) => {
    const prepare = kind === 'invoice' ? prepareNumberedFinanceInvoice : prepareNumberedFinanceCredit
    const { receipt: numbered } = await prepare(f.prisma, actor, input, runtime)
    const id = numbered.resultId
    const finalized = await finalizeFixtureInvoice({ prisma: f.prisma, actor, kind, ledgerId, lifecycle, files,
      documentId: id, availabilityOccurredAt })
    const row = await f.prisma.financeNativeDocument.findFirstOrThrow({ where: { ledgerId, id },
      include: { legalEvidence: true } })
    if (!row.legalEvidence) throw Error('Finalized document has no retained rule evidence')
    const evidence = storedLegalDocumentEvidence(row.legalEvidence)
    assertNativeReadAmounts(evidence, amounts)
    const content = FinanceDraftContentSchema.parse(row.content)
    return { id, content, receipt: finalized.receipt, evidence, issuer }
  }
  const invoice = async (amounts: Amounts = registered ? ['100.00', '20.00', '120.00'] : ['100.00', '0.00', '100.00'],
    recordId = 'record-1', currency = 'GBP', availabilityOccurredAt?: string) => {
    const content = nativeReadCommercialContent(f.content(recordId, amounts[0]), '2026-01-05', registered, currency)
    const request = { ...f.request(recordId, amounts[0]), content }
    await f.drafts.save(actor, request)
    const saved = await f.prisma.financeDraftEvent.findFirstOrThrow({
      where: { draftId: request.draftId, revision: 1 } })
    const issued = await document('invoice', { contractVersion: 1, key: randomUUID(), ledgerId, draftId: request.draftId,
      expectedDraftHash: saved.contentHash, expectedDraftRevision: 1, issuer: configuration.reference,
      seriesId: invoiceSeries, facts: issuer.facts('2026-01-05') }, amounts, availabilityOccurredAt)
    return { ...issued, request }
  }
  const credit = async (original: Awaited<ReturnType<typeof invoice>>, amounts: Amounts) => {
    const { expectedCorrectionSequence } = await readFinanceNativeCreditReview(f.prisma, actor,
      { ledgerId, originalInvoiceId: original.id })
    const date = original.content.issueDate!.value
    return document('credit', { contractVersion: 1, key: randomUUID(), ledgerId, issuer: configuration.reference,
      originalInvoiceId: original.id, expectedCorrectionSequence, seriesId: creditSeries, issueDate: date,
      reason: 'Recorded correction', correction: { correctionCase: 'agreed_price_reduction', eventDate: date,
        vatStatusUnchanged: true, refundOrOffsetDate: null, accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null,
        retentionExtensionThrough: null, legalHold: false },
      lines: [{ lineId: 'line-1', netAmount: amounts[0], quantity: '1' }] }, amounts)
  }
  const settlement = async (amount = '150.00') => {
    const id = randomUUID(), sourceKey = randomUUID()
    const receipt = await action('settlement.record', id, async op => {
      await client.query('INSERT INTO finance_native_settlements(id,ledger_id,issuer_id,issuer_version,debtor_binding_id,' +
        'economic_debtor,payer,currency,amount,received_date,source_key,evidence,operation_id)' +
        " VALUES($1,$2,$3,1,$4,$5,$6,'GBP',$7,'2026-01-05',$8,$9,$10)",
      [id, ledgerId, issuerId, f.reference.authorityBindingId, f.reference,
        { reference: null, description: 'Independent third-party payer' }, amount, sourceKey,
        { kind: 'manual', sourceKey, reference: 'Observed receipt', attachmentId: null }, op])
    }); return { id, receipt }
  }
  const allocate = async (invoiceId: string, sourceId: string, amount: string, kind = 'settlement', date = '2026-01-05') => {
    const id = randomUUID()
    const receipt = await action('allocation.create', id, async op => {
      await client.query('INSERT INTO finance_native_allocations(id,ledger_id,settlement_id,credit_id,invoice_id,' +
        "currency,amount,disputed_amount,effective_date,operation_id) VALUES($1,$2,$3,$4,$5,'GBP',$6,0,$7,$8)",
      [id, ledgerId, kind === 'settlement' ? sourceId : null, kind === 'credit' ? sourceId : null,
        invoiceId, amount, date, op])
    }); return { id, receipt }
  }
  const reverse = async (allocationId: string, date = '2026-01-07') => {
    const id = randomUUID()
    return action('allocation.reverse', id, async op => {
      await client.query('INSERT INTO finance_native_allocation_reversals(id,ledger_id,allocation_id,effective_date,' +
        "reason,operation_id) VALUES($1,$2,$3,$4,'Recorded reversal',$5)", [id, ledgerId, allocationId, date, op])
    })
  }
  const refund = async (sourceId: string, amount: string, kind = 'settlement') => {
    const id = randomUUID(), sourceKey = randomUUID()
    return action('refund.record', id, async op => {
      await client.query('INSERT INTO finance_native_refunds(id,ledger_id,settlement_id,credit_id,currency,amount,' +
        "refunded_date,source_key,evidence,operation_id) VALUES($1,$2,$3,$4,'GBP',$5,'2026-01-06',$6,$7,$8)",
      [id, ledgerId, kind === 'settlement' ? sourceId : null, kind === 'credit' ? sourceId : null, amount, sourceKey,
        { kind: 'manual', sourceKey, reference: 'Observed refund', attachmentId: null }, op])
    })
  }
  const remap = async (documentId: string, recordId: string) => {
    const id = randomUUID()
    return action('association.remap', id, async op => {
      await client.query('INSERT INTO finance_native_associations(id,ledger_id,document_id,revision,binding_id,client,' +
        "reason,operation_id) VALUES($1,$2,$3,2,$4,$5,'Reviewed display association',$6)",
      [id, ledgerId, documentId, f.reference.authorityBindingId, { ...f.reference, nativeRecordId: recordId }, op])
    })
  }
  for (const resourceType of ['finance_invoice', 'finance_credit'] as const)
    await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
      resourceType, action: 'create', effect: 'allow', createdBy: actor.actor.actorId,
      bindings: [{ actorType: 'user', actorId: actor.actor.actorId }] })
  const grants = new Map<string, string>()
  for (const resourceType of ['finance_issuer', 'finance_invoice', 'finance_credit', 'finance_settlement', 'finance_forecast'] as const) {
    const grant = await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
      resourceType, action: 'view', effect: 'allow', createdBy: f.state.actor.actor.actorId,
      bindings: [{ actorType: 'user', actorId: f.state.actor.actor.actorId }] })
    grants.set(resourceType, grant.id)
  }
  return { f, files, client, ledgerId, issuerId, issuer, invoiceSeries, creditSeries, policies, action, invoice, credit,
    settlement, allocate, reverse, refund, remap, grants,
    reads: createFinanceNativeReadService(f.prisma), actor: f.state.actor, snapshot: { ledgerId } }
}
