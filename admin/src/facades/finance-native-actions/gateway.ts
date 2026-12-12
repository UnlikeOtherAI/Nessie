import type { ApiClient } from '@nessie/client-core'
import { FinanceDraftRecordSchema, FinanceNativeHashSchema, FinanceNativeIdSchema, canonicalExecutorJson,
  type FinanceNativeAction } from '@nessie/schemas'
import { FinanceNativeRecoveryQuerySchema } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeCreditPrepareSchema, FinanceNativeInvoicePrepareSchema } from '@nessie/schemas/finance-native-legal'
import { z } from 'zod'
import type { FinanceNativeIssuerGateway } from '../finance-native-issuer/gateway'
import type { FinanceNativeDocumentsReader } from '../finance-native-documents/contracts'
import { NativeDocumentDetailSchema } from '../finance-native-documents/contracts'
import { NativeCreditOriginalReviewSchema, NativeInvoiceSourcePreparationSchema,
  parseNativeMutation, parseNativeRecovery, type FinanceNativeActionGateway,
  type NativeActionContext, type NativeActionKind } from './contracts'
import { actionName, preparationAction } from './model'

const base = '/api/v1/finance/native'
export const sha256Hex = async (bytes: Uint8Array<ArrayBuffer>) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('')

export const nativeCommandHash = (action: FinanceNativeAction, command: unknown) =>
  sha256Hex(new TextEncoder().encode(canonicalExecutorJson({
    commitmentVersion: 'finance-native-command-v1', contractVersion: 1, action, command,
  })))

const DraftRevision = z.object({ ledgerId: FinanceNativeIdSchema, draftId: FinanceNativeIdSchema,
  revision: z.number().int().positive(), draftHash: FinanceNativeHashSchema }).strict()

/** Subtraction uses exact decimal strings from the retained calculation and cumulative issued credit. */
export const remainingCreditNet = (total: string, used: string): string => {
  const [whole, fraction = ''] = total.split('.')
  const [usedWhole, usedFraction = ''] = used.split('.')
  const scale = Math.max(fraction.length, usedFraction.length)
  const rest = BigInt(whole + fraction.padEnd(scale, '0')) - BigInt(usedWhole + usedFraction.padEnd(scale, '0'))
  if (rest < 0n) throw new Error('Invalid credit capacity')
  const digits = rest.toString().padStart(scale + 1, '0')
  return scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits
}

export const createConnectedFinanceNativeActionGateway = (api: Pick<ApiClient, 'get' | 'post'>,
  issuerGateway: Pick<FinanceNativeIssuerGateway, 'issuer' | 'series'>,
  documents: Pick<FinanceNativeDocumentsReader, 'getDocument'>): FinanceNativeActionGateway => {
  const reviewOriginal = async (ledgerId: string, originalInvoiceId: string) =>
    NativeCreditOriginalReviewSchema.parse(await api.post(base + '/credits/review', { ledgerId, originalInvoiceId }))
  const load = async (kind: NativeActionKind, ledgerId: string, targetId: string): Promise<NativeActionContext> => {
    const [issuer, series] = await Promise.all([issuerGateway.issuer(ledgerId), issuerGateway.series(ledgerId)])
    if (!issuer) throw new Error('Issuer setup required')
    if (kind === 'invoice') {
      const [draft, revision] = await Promise.all([
        api.get('/api/v1/finance/drafts/' + encodeURIComponent(targetId), FinanceDraftRecordSchema),
        api.get(base + '/drafts/' + encodeURIComponent(targetId) + '/revision?' + new URLSearchParams({ ledgerId }), DraftRevision),
      ])
      if (draft.id !== targetId || revision.draftId !== targetId || revision.ledgerId !== ledgerId
        || revision.revision !== draft.revision) throw new Error('Draft revision changed')
      return { kind, ledgerId, issuer, series, draft, draftHash: revision.draftHash }
    }
    const [review, detail] = await Promise.all([reviewOriginal(ledgerId, targetId),
      documents.getDocument({ kind: 'invoice', documentId: targetId, snapshot: { ledgerId } })])
    const original = NativeDocumentDetailSchema.parse(detail).document.value
    const source = review.originalInvoice
    if (review.ledgerId !== ledgerId || original.id !== targetId || source.id !== targetId
      || source.number !== original.number
      || canonicalExecutorJson(source.content) !== canonicalExecutorJson(original.content)
      || canonicalExecutorJson(source.calculation) !== canonicalExecutorJson(original.calculation))
      throw new Error('Original invoice changed')
    const remainingLines = source.calculation.lines.flatMap(line => {
      const used = review.priorCredits.find(previous => previous.lineId === line.lineId)
      if (!used) throw new Error('Credit capacity unavailable')
      const netAmount = remainingCreditNet(line.netAmount, used.netAmount)
      return /[1-9]/.test(netAmount) ? [{ lineId: line.lineId, netAmount }] : []
    })
    return { kind, ledgerId, issuer, series, original, remainingLines,
      correctionSequence: review.expectedCorrectionSequence }
  }
  return {
    load,
    review: async input => {
      const { kind, command } = input
      const preparationHash = await nativeCommandHash(preparationAction(kind), command)
      if (kind === 'invoice') {
        const preparation = NativeInvoiceSourcePreparationSchema.parse(await api.post(base + '/invoices/review', command))
        return { kind, command, preparation, inputHash: preparation.inputHash, preparationHash,
          calculation: preparation.calculation, issueReadiness: 'unavailable' }
      }
      const originalReview = await reviewOriginal(input.command.ledgerId, input.command.originalInvoiceId)
      const inputHash = await nativeCommandHash(actionName(kind), command)
      return { kind, command, originalReview, inputHash, preparationHash, calculation: null, issueReadiness: 'unavailable' }
    },
    prepareInvoice: async command => parseNativeMutation(await api.post(base + '/invoices/prepare', FinanceNativeInvoicePrepareSchema.parse(command))),
    prepareCredit: async command => parseNativeMutation(await api.post(base + '/credits/prepare', FinanceNativeCreditPrepareSchema.parse(command))),
    recover: async query => {
      const original = FinanceNativeRecoveryQuerySchema.parse(query)
      const search = new URLSearchParams({ ledgerId: original.ledgerId, action: original.action })
      return parseNativeRecovery(await api.get(base + '/operations/' + encodeURIComponent(original.key) + '?' + search))
    },
  }
}

export const createFinanceNativeActionGateway = (api: Pick<ApiClient, 'get'>,
  readers: Pick<FinanceNativeActionGateway, 'load' | 'review'>): FinanceNativeActionGateway => ({
  load: readers.load,
  review: readers.review,
  recover: async query => {
    const original = FinanceNativeRecoveryQuerySchema.parse(query)
    const search = new URLSearchParams({ ledgerId: original.ledgerId, action: original.action })
    return parseNativeRecovery(await api.get(base + '/operations/' + encodeURIComponent(original.key) + '?' + search))
  },
})
