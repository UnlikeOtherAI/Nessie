import { createHash, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Client } from 'pg'
import { FinanceDraftContentSchema, type FinanceDraftContent } from '@nessie/schemas'
import type { FinanceNativeDocumentEvidence } from '@nessie/schemas/finance-native-operations'
import { nativeReadIssuer, nativeReadCommercialContent, nativeReadIssueEvidence, nativeReadCorrectionInput,
  nativeReadCreditEvidence, persistNativeReadEvidence, assertNativeReadAmounts } from './finance-native-read-evidence.fixture.js'
import { createFinanceDraftFixture } from './finance-drafts-fixture.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { createFinanceNativeReadService } from '../src/services/finance-native-read/index.js'

export const nativeReadDbAvailable = Boolean(process.env.DATABASE_URL
  && new URL(process.env.DATABASE_URL).pathname.includes('clients_finance'))
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
type Amounts = [string, string, string]
/** Evaluated immutable seeds probe the real reader; they grant no source/authority or legal issue admission. */
export async function nativeReadFixture(t: TestContext, registered = true) {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
  await client.connect(); t.after(async () => { await client.query('ROLLBACK'); await client.end() })
  await client.query("SET timezone='UTC'; SET lock_timeout='3s'; SET statement_timeout='8s'")
  const ledgerId = randomUUID(), issuerId = randomUUID()
  const issuer = nativeReadIssuer({ organizationId: f.org.id, teamId: f.team.id, issuerId,
    configurationVersion: 1 }, registered)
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
      if (name === 'invoice.issue') await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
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
    [ledgerId, issuerId, configuration, hash({ configuration, commercialProfile }), commercialProfile, op])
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
  const document = async (kind: 'invoice' | 'credit', content: FinanceDraftContent, amounts: Amounts,
    source: { draftId: string } | { invoiceId: string },
    original?: { id: string; evidence: FinanceNativeDocumentEvidence }) => {
    const id = randomUUID(), [netAmount, taxAmount, grossAmount] = amounts
    const currency = content.currency!.value
    const selectedSeries = kind === 'invoice' ? invoiceSeries : creditSeries
    let evidence!: FinanceNativeDocumentEvidence
    const receipt = await action(kind + '.issue', id, async op => {
      evidence = original ? nativeReadCreditEvidence(await nativeReadCorrectionInput(client, ledgerId,
        original, op, f.state.actor.actor.actorId, selectedSeries, netAmount), id, original.evidence)
        : nativeReadIssueEvidence(issuer, content, id, op, f.state.actor.actor.actorId, selectedSeries)
      const calculation = assertNativeReadAmounts(evidence, amounts)
      await client.query('INSERT INTO finance_native_documents(id,ledger_id,issuer_id,issuer_version,kind,series_id,' +
        'source_draft_id,source_draft_revision,original_invoice_id,reason,debtor_binding_id,economic_debtor,issue_date,' +
        'due_date,currency,net_amount,tax_amount,gross_amount,content,calculation,policies,evidence_hash,operation_id)' +
        " VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)",
      [id, ledgerId, issuerId, kind, selectedSeries,
        'draftId' in source ? source.draftId : null, 'draftId' in source ? 1 : null,
        'invoiceId' in source ? source.invoiceId : null, kind === 'credit' ? 'Recorded correction' : null,
        content.billTo.reference.authorityBindingId, content.billTo.reference, content.issueDate!.value,
        content.dueDate?.value ?? null, currency, netAmount, taxAmount, grossAmount, content, calculation,
        policies, evidence.evidenceHash, op])
      for (const line of calculation.lines) {
        await client.query('INSERT INTO finance_native_document_components(ledger_id,document_id,line_id,kind,' +
          "component_id,amount) VALUES($1,$2,$3,'net','',$4)", [ledgerId, id, line.lineId, line.netAmount])
        for (const tax of line.taxComponents) await client.query('INSERT INTO finance_native_document_components(' +
          "ledger_id,document_id,line_id,kind,component_id,amount) VALUES($1,$2,$3,'tax',$4,$5)",
        [ledgerId, id, line.lineId, tax.componentId, tax.amount])
      }
      await client.query('INSERT INTO finance_native_associations(id,ledger_id,document_id,revision,binding_id,client,' +
        "reason,operation_id) VALUES($1,$2,$3,1,$4,$5,'Issued association',$6)",
      [randomUUID(), ledgerId, id, content.billTo.reference.authorityBindingId, content.billTo.reference, op])
      await persistNativeReadEvidence(client, ledgerId, evidence)
    })
    return { id, content, receipt, evidence, issuer }
  }
  const invoice = async (amounts: Amounts = registered ? ['100.00', '20.00', '120.00'] : ['100.00', '0.00', '100.00'],
    recordId = 'record-1', currency = 'GBP') => {
    const content = nativeReadCommercialContent(f.content(recordId, amounts[0]), '2026-01-05', registered, currency)
    const request = { ...f.request(recordId, amounts[0]), content }
    await f.drafts.save(f.state.actor, request)
    return document('invoice', content, amounts, { draftId: request.draftId })
  }
  const credit = (original: Awaited<ReturnType<typeof invoice>>, amounts: Amounts) => document('credit',
    FinanceDraftContentSchema.parse({ ...original.content, lines: nativeReadCommercialContent(
      f.content('record-1', amounts[0]), original.content.issueDate!.value, registered,
      original.content.currency!.value).lines }), amounts, { invoiceId: original.id }, original)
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
  const allocate = async (invoiceId: string, sourceId: string, amount: string, kind = 'settlement') => {
    const id = randomUUID()
    const receipt = await action('allocation.create', id, async op => {
      await client.query('INSERT INTO finance_native_allocations(id,ledger_id,settlement_id,credit_id,invoice_id,' +
        "currency,amount,disputed_amount,effective_date,operation_id) VALUES($1,$2,$3,$4,$5,'GBP',$6,0,'2026-01-05',$7)",
      [id, ledgerId, kind === 'settlement' ? sourceId : null, kind === 'credit' ? sourceId : null, invoiceId, amount, op])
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
  const grants = new Map<string, string>()
  for (const resourceType of ['finance_issuer', 'finance_invoice', 'finance_credit', 'finance_settlement', 'finance_forecast'] as const) {
    const grant = await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
      resourceType, action: 'view', effect: 'allow', createdBy: f.state.actor.actor.actorId,
      bindings: [{ actorType: 'user', actorId: f.state.actor.actor.actorId }] })
    grants.set(resourceType, grant.id)
  }
  return { f, client, ledgerId, issuerId, action, invoice, credit, settlement, allocate, reverse, refund, remap, grants,
    reads: createFinanceNativeReadService(f.prisma), actor: f.state.actor, snapshot: { ledgerId } }
}
