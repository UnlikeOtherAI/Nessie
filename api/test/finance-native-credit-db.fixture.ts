import { randomUUID } from 'node:crypto'
import { FinanceNativeCreditCommitSchema } from '@nessie/schemas/finance-native-operations'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { createFinanceNativeSeries, executeFinanceNativeMutation } from '../src/services/finance-native-core/index.js'
import { prepareFinanceNativeCredit } from '../src/services/finance-native-credit/preparation.js'

/** Synthetic commercial records only. This deliberately does not claim lifecycle admission or legal issue. */
export async function createFinanceNativeCreditFixture(country: 'GB' | 'CZ' = 'GB', price = '100') {
  const f = await createFinanceNativeCoreFixture(country)
  await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  await f.grant({ resourceType: 'finance_credit', action: 'create' })
  const draft = await f.saveDraft()
  if (price !== '100') {
    const request = { ...draft.request, key: randomUUID(), expectedRevision: 1,
      content: { ...draft.request.content, lines: draft.request.content.lines.map(line => ({ ...line,
        unitPrice: { value: price, source: { kind: 'entered' as const } } })) } }
    await f.drafts.save(f.actor, request)
    const event = await f.prisma.financeDraftEvent.findFirstOrThrow({ where: { draftId: request.draftId,
      organizationId: f.org.id, teamId: f.team.id, revision: 2 } })
    draft.command.expectedDraftRevision = 2; draft.command.expectedDraftHash = event.contentHash
    draft.request.content = request.content
  }
  const invoice = await f.issue(draft.command)
  const creditSeries = { ...f.series, key: randomUUID(), seriesId: randomUUID(), kind: 'credit' as const, prefix: 'C/' }
  await createFinanceNativeSeries(f.prisma, f.actor, creditSeries)
  const command = (netAmount = '10.00') => FinanceNativeCreditCommitSchema.parse({ contractVersion: 1,
    ledgerId: f.ledgerId, key: randomUUID(), originalInvoiceId: invoice.receipt.resultId,
    expectedCorrectionSequence: '0', issuer: f.configuration.reference, seriesId: creditSeries.seriesId,
    issueDate: '2026-11-09', reason: 'Agreed reduction',
    correction: { correctionCase: 'agreed_price_reduction', eventDate: '2026-11-09', vatStatusUnchanged: true,
      refundOrOffsetDate: null, accountingPeriodEnd: '2026-12-31',
      vatPeriodEnd: country === 'CZ' ? '2026-11-30' : null, retentionExtensionThrough: null, legalHold: false },
    lines: [{ lineId: 'line-1', netAmount, quantity: '1' }] })
  const writer = { schema: FinanceNativeCreditCommitSchema, action: 'credit.issue' as const,
    prepare: prepareFinanceNativeCredit }
  const recordSynthetic = (input: unknown) => executeFinanceNativeMutation(f.prisma, f.actor, input, writer)
  return { ...f, draft, invoice, creditSeries, command, writer, recordSynthetic }
}
