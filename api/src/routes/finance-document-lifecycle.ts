import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { AuthorizedActionContext, FinanceNativeAction, FinanceNativeMutationResult,
  FinanceNativeReceipt } from '@nessie/schemas'
import { FINANCE_NATIVE_API_BASE as Base } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeCreditPrepareSchema, FinanceNativeInvoicePrepareSchema, FinanceNativeLegalFinalizeSchema,
  FinanceNativeLegalReadSchema, FinanceNativeLegalRecordCommandSchema } from '@nessie/schemas/finance-native-legal'
import { financeNativeRequirement } from '../services/finance-native-core/transaction.js'
import { financeNativeLegalAction } from '../services/finance-native-legal/index.js'
import { FinanceNativeCreditReviewQuerySchema } from '../services/finance-native-credit/index.js'
import { FinanceNativeArtifactPrepareSchema, FinanceNativeArtifactReadSchema,
  FinanceNativeArtifactReceiptSchema, type FinanceNativeArtifactService } from '../services/finance-native-artifacts/index.js'
import { FinancePreparationQuery, listFinancePreparations,
  readFinanceDraftRevision } from '../services/finance-native-read/preparations.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse,
  financeNativeTransportOutput as output } from './finance-native-boundary.js'
import { verifiedFinanceMutation } from './finance-native-commands.js'
import type { FinanceProposalCommit } from '../services/finance-proposals.js'
import type { DocumentProposalPort } from '../services/finance-native-proposals/documents.js'
import type { RouteDeps } from './types.js'

const Empty = z.object({}).strict()
const Id = z.string().uuid().transform(value => value.toLowerCase())
const Draft = z.object({ draftId: Id }).strict()
const Document = z.object({ documentId: Id }).strict()
const Ledger = z.object({ ledgerId: Id }).strict()
const Kind = z.enum(['invoice', 'credit'])
const detailQuery = Ledger.extend({ kind: Kind }).strict()
type Actor = AuthorizedActionContext
type Command<M extends z.ZodTypeAny> = (actor: Actor, input: z.output<M>,
  approval?: FinanceProposalCommit<FinanceNativeReceipt>) => Promise<FinanceNativeMutationResult>
export interface DocumentLifecycleOperations {
  reviewInvoice(actor: Actor, input: z.output<typeof FinanceNativeInvoicePrepareSchema>): Promise<unknown>
  reviewCredit(actor: Actor, input: z.output<typeof FinanceNativeCreditReviewQuerySchema>): Promise<unknown>
  prepareInvoice: Command<typeof FinanceNativeInvoicePrepareSchema>
  prepareCredit: Command<typeof FinanceNativeCreditPrepareSchema>
  record: Command<typeof FinanceNativeLegalRecordCommandSchema>
  reviewLegalOriginal(actor: Actor, input: z.output<typeof FinanceNativeLegalRecordCommandSchema>): Promise<void>
  finalize: Command<typeof FinanceNativeLegalFinalizeSchema>
  readPreparation: DocumentProposalPort['readPreparation']
  readEvidence(actor: Actor, input: z.output<typeof FinanceNativeLegalReadSchema>): Promise<unknown>
  artifacts: FinanceNativeArtifactService
}
const view = (kind: 'invoice' | 'credit') => ({
  resourceType: kind === 'invoice' ? 'finance_invoice' as const : 'finance_credit' as const, action: 'view' as const,
})

export function registerFinanceDocumentLifecycleRoutes(app: FastifyInstance, deps: RouteDeps,
  operations: () => DocumentLifecycleOperations) {
  const boundary = createFinanceNativeRouteBoundary(deps)
  type Intent = { contractVersion: 1; ledgerId: string; key: string }
  function mutation<C extends Intent>(path: string, schema: z.ZodType<C>, actionOf: (command: C) => FinanceNativeAction,
    invoke: (service: DocumentLifecycleOperations, actor: Actor, command: C) => Promise<FinanceNativeMutationResult>) {
    app.post(Base + path, (request, reply) => boundary(request, reply, true, async (actor, protect) => {
      if (!parse(Empty, request.query, reply)) return undefined
      const command = parse(schema, request.body, reply)
      if (!command) return undefined
      const action = actionOf(command)
      return protect([financeNativeRequirement(action)], async () =>
        verifiedFinanceMutation(action, command, await invoke(operations(), actor, command)))
    }))
  }
  mutation('/invoices/prepare', FinanceNativeInvoicePrepareSchema, () => 'invoice.prepare',
    (service, actor, command) => service.prepareInvoice(actor, command))
  mutation('/credits/prepare', FinanceNativeCreditPrepareSchema, () => 'credit.prepare',
    (service, actor, command) => service.prepareCredit(actor, command))
  mutation('/legal/records', FinanceNativeLegalRecordCommandSchema, financeNativeLegalAction,
    (service, actor, command) => service.record(actor, command))
  mutation('/legal/finalize', FinanceNativeLegalFinalizeSchema,
    cmd => cmd.documentKind === 'invoice' ? 'invoice.issue' : 'credit.issue',
    (service, actor, command) => service.finalize(actor, command))

  app.post(Base + '/invoices/review', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const input = parse(FinanceNativeInvoicePrepareSchema, request.body, reply)
    if (!input) return undefined
    return protect([financeNativeRequirement('invoice.prepare')], () => operations().reviewInvoice(actor, input))
  }))
  app.post(Base + '/credits/review', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const input = parse(FinanceNativeCreditReviewQuerySchema, request.body, reply)
    if (!input) return undefined
    return protect([view('invoice')], () => operations().reviewCredit(actor, input))
  }))
  app.get(Base + '/drafts/:draftId/revision', (request, reply) => boundary(request, reply, false, async (actor, protect) => {
    const route = parse(Draft, request.params, reply)
    if (!route) return undefined
    const query = parse(Ledger, request.query, reply)
    if (!query) return undefined
    return protect([financeNativeRequirement('invoice.prepare')], () =>
      readFinanceDraftRevision(deps.prisma, actor, query.ledgerId, route.draftId))
  }))
  app.get(Base + '/preparations', (request, reply) => boundary(request, reply, false, async (actor, protect) => {
    const query = parse(FinancePreparationQuery, request.query, reply)
    if (!query) return undefined
    return protect([view(query.kind)], () => listFinancePreparations(deps.prisma, deps.encryptionKeyRing,
      actor, query, (current, input) => operations().readPreparation(current, input)))
  }))
  app.get(Base + '/preparations/:documentId', (request, reply) => boundary(request, reply, false, async (actor, protect) => {
    const route = parse(Document, request.params, reply)
    if (!route) return undefined
    const query = parse(detailQuery, request.query, reply)
    if (!query) return undefined
    return protect([view(query.kind)], () => operations().readPreparation(actor, { ...query, ...route }))
  }))
  app.post(Base + '/legal/evidence/query', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const input = parse(FinanceNativeLegalReadSchema, request.body, reply)
    if (!input) return undefined
    const target = input.target
    const kind = target.kind === 'document' ? target.documentKind : target.kind === 'draft' ? 'invoice' : 'credit'
    return protect([view(kind)], () => operations().readEvidence(actor, input))
  }))
  app.post(Base + '/artifacts/prepare', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const input = parse(FinanceNativeArtifactPrepareSchema, request.body, reply)
    if (!input) return undefined
    return protect([view(input.kind)], async () => output(FinanceNativeArtifactReceiptSchema,
      await operations().artifacts.prepare(actor, input)))
  }))
  app.get(Base + '/artifacts/download', (request, reply) => boundary(request, reply, false, async (actor, protect) => {
    const input = parse(FinanceNativeArtifactReadSchema, request.query, reply)
    if (!input) return undefined
    const ifRange = request.headers['if-range']
    const opened = await protect([view(input.kind)], () => operations().artifacts.open(actor, input, {
      range: request.headers.range, ifRange: typeof ifRange === 'string' ? ifRange : undefined }))
    return reply.code(opened.statusCode).headers(opened.headers).send(opened.stream)
  }))
}
