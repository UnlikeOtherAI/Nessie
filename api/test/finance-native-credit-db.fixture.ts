import { randomUUID } from 'node:crypto'
import { FinanceNativeCreditCommitSchema } from '@nessie/schemas/finance-native-operations'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { createFinanceNativeSeries } from '../src/services/finance-native-core/index.js'
import { persistFinanceNativeLegalPreparation } from '../src/services/finance-native-legal/preparation.js'
import { persistFinanceNativeArtifactSources } from '../src/services/finance-native-artifacts/original-files.js'
import { prepareFinanceNativeCredit } from '../src/services/finance-native-credit/preparation.js'

/** Real lifecycle operations against an isolated test tenant and its ticket evidence. */
export async function createFinanceNativeCreditFixture(country: 'GB' | 'CZ' = 'GB', price = '100') {
  const f = await createFinanceNativeCoreFixture(country)
  try {
    return await initializeCreditFixture(f, country, price)
  } catch (error) {
    await f.close()
    throw error
  }
}
async function initializeCreditFixture(f: Awaited<ReturnType<typeof createFinanceNativeCoreFixture>>,
  country: 'GB' | 'CZ', price: string) {
  await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  await f.grant({ resourceType: 'finance_credit', action: 'create' })
  for (const resourceType of ['finance_invoice', 'finance_credit'] as const)
    await f.grant({ resourceType, action: 'view' })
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
  const invoice = await f.finalized('invoice', draft.command)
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
  const writer = { schema: FinanceNativeCreditCommitSchema, action: 'credit.prepare' as const,
    prepare: async (...args: Parameters<typeof prepareFinanceNativeCredit>) => {
      const [context] = args
      const prepared = await prepareFinanceNativeCredit(...args)
      return { ...prepared, apply: async () => {
        await prepared.apply()
        await persistFinanceNativeArtifactSources(f.prisma, context, prepared.resultId, f.files)
        await persistFinanceNativeLegalPreparation(context, prepared.resultId)
      } }
    } }
  const recordCredit = (input: unknown) => f.finalized('credit', input)
  return { ...f, draft, invoice, creditSeries, command, writer, recordCredit }
}
