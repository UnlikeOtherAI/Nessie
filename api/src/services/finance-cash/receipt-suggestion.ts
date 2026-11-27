import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FINANCE_RECEIPT_SUGGESTION_CLAIM_MS, FinanceCashReceiptCategorySchema,
  type FinanceReceiptSuggestionBlock } from '@nessie/schemas/finance-cash-receipt-category'
import { attributionFromActorContext, createInferenceService, isCreditsExhaustedError,
  resolveRuntimeProvider, type createModelClient, type FileService, type LedgerIdentityService } from '@nessie/runtime'
import { resolveOrganisationModel } from '@nessie/team-admin'
import { readPdfDocumentText } from '@nessie/worker/attachment-content'
import { prepareFinanceNativeAccess } from '../finance-native-access.js'
import { organisationChatJson } from '../organisation-model-call.js'
import { activeExpenseCategories } from './receipt-category.js'
import { FINANCE_RECEIPT_READER, receiptReaderMessages, receiptReading, unreadableReceipt,
  type ReceiptReaderInput, type ReceiptReading } from './receipt-reader.js'
import { readCashReceiptOriginal } from './receipts.js'
import { FinanceCashError } from './values.js'

type Db = Prisma.TransactionClient
type Scope = { organizationId: string; teamId: string }

const SYSTEM_COMPONENT = 'finance-receipt-category'
/** The level a receipt is read on, under the team's residency. */
const TIER = 'medium'
/** Shorter than the claim, so a slow call settles before anyone may take it over. */
const CALL_TIMEOUT_MS = 120_000
const PDF_PAGES = 5

export type ReceiptSuggestionDeps = {
  prisma: PrismaClient
  fileService: FileService
  config: ModelConfig
  ledgerIdentity: LedgerIdentityService | null
  logger: { warn: (bindings: unknown, message: string) => void }
  /** Test seam; production always uses the egress-pinned runtime client. */
  createClient?: typeof createModelClient
}

type Model = { provider: string; model: string }

/** The connector's own answer, asked the way agent runs ask it before sending a picture. */
const readsPictures = async (config: ModelConfig, { provider, model }: Model) => {
  const service = createInferenceService({ ...config, modelName: model, serviceId: provider,
    provider: resolveRuntimeProvider(provider) ?? config.provider })
  try {
    return (await service.getCapabilities(model)).effectiveSnapshot.supportsVision
  } finally { service.close() }
}

const receiptSelect = {
  id: true, label: true, mime: true, originalSha256: true, revision: true, voidedAt: true, categoryId: true,
  supplier: { select: { name: true } }, payableBill: { select: { id: true } },
  entries: { take: 1, select: { id: true, reversedBy: { select: { id: true } },
    classification: { select: { categoryIds: true } } } },
} satisfies Prisma.FinanceCashReceiptSelect

const suggestionSelect = {
  inputHash: true, state: true, reason: true, readFacts: true, requestedAt: true,
  category: { select: { id: true, name: true } },
} satisfies Prisma.FinanceCashReceiptSuggestionSelect

async function loadSubject(db: Db, deps: ReceiptSuggestionDeps, scope: Scope, receiptId: string) {
  const book = await db.financeCashBook.findUnique({ where: { organizationId_teamId: scope }, select: { id: true } })
  if (!book) throw new FinanceCashError('not_found')
  const bookId = book.id
  const receipt = await db.financeCashReceipt.findUnique({
    where: { bookId_id: { bookId, id: receiptId } }, select: receiptSelect,
  })
  if (!receipt) throw new FinanceCashError('not_found')
  const categories = await db.financeCashLabel.findMany({ where: activeExpenseCategories(bookId),
    orderBy: [{ nameKey: 'asc' }, { id: 'asc' }], select: { id: true, name: true } })
  const resolution = deps.config.apiKey ? await resolveOrganisationModel(db, {
    // The team's own reading, not an agent's tier: who may choose a level does not apply.
    config: deps.config, levelAccess: 'ignore', ...scope, tier: TIER,
  }) : null
  const model = resolution && resolution.kind !== 'unavailable' ? { provider: resolution.provider,
    model: resolution.model, effort: resolution.kind === 'assigned' ? resolution.effort : 'none' as const } : null
  let blocked: FinanceReceiptSuggestionBlock | null = null
  if (!categories.length) blocked = 'no_categories'
  else if (!model) blocked = 'no_model'
  else if (receipt.mime.startsWith('image/') && !await readsPictures(deps.config, model)) {
    blocked = 'model_cannot_read_images'
  }
  const expense = receipt.entries[0]
  const appliedIds = expense ? expense.classification?.categoryIds ?? []
    : receipt.categoryId ? [receipt.categoryId] : []
  const split = appliedIds.length > 1
  const applied = appliedIds.length === 1 ? await db.financeCashLabel.findUnique({
    where: { bookId_id: { bookId, id: appliedIds[0]! } }, select: { id: true, name: true, archived: true },
  }) : null
  const inputHash = model ? createHash('sha256').update(JSON.stringify([FINANCE_RECEIPT_READER,
    receipt.originalSha256, receipt.label, receipt.supplier?.name ?? null, categories,
    model.provider, model.model])).digest('hex') : null
  const where = { bookId, receiptId }
  const saved = (inputHash ? await db.financeCashReceiptSuggestion.findUnique({
    where: { bookId_receiptId_inputHash: { ...where, inputHash } }, select: suggestionSelect,
  }) : null) ?? await db.financeCashReceiptSuggestion.findFirst({
    where, orderBy: { requestedAt: 'desc' }, select: suggestionSelect,
  })
  const abandoned = saved?.state === 'running'
    && Date.now() - saved.requestedAt.getTime() > FINANCE_RECEIPT_SUGGESTION_CLAIM_MS
  return { bookId, receipt, categories, model, blocked, applied, split, inputHash, saved,
    entryId: expense?.id ?? null, current: Boolean(saved && saved.inputHash === inputHash && !abandoned),
    editable: !receipt.voidedAt && !receipt.payableBill && !expense?.reversedBy && !split }
}

export async function readCashReceiptCategory(deps: ReceiptSuggestionDeps, scope: Scope,
  receiptId: string, write: boolean) {
  return deps.prisma.$transaction(async tx => {
    const subject = await loadSubject(tx, deps, scope, receiptId)
    const { saved, receipt, editable } = subject
    return FinanceCashReceiptCategorySchema.parse({
      ...scope, receiptId: receipt.id, revision: receipt.revision, write,
      applied: subject.applied, entryId: subject.entryId, split: subject.split,
      editable: write && editable, categories: write && editable ? subject.categories : [],
      blocked: editable ? subject.blocked : null,
      suggestion: saved && { state: saved.state, category: saved.category, reason: saved.reason,
        read: saved.readFacts, requestedAt: saved.requestedAt.toISOString(), current: subject.current },
    })
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
}

/** One locked step of a suggestion, under the person's current right to change the cash book. */
async function inBook<T>(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  work: (tx: Db, scope: Scope, userId: string) => Promise<T>) {
  const access = await prepareFinanceNativeAccess(deps.prisma, actor, { resourceType: 'finance_cash', action: 'create' })
  const { organizationId, teamId } = access
  try {
    return await deps.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
      await access.lockForCommit(tx)
      await access.consume(tx)
      const result = await work(tx, { organizationId, teamId }, access.sponsorUserId)
      await access.consume(tx)
      return result
    }, { timeout: 30000 })
  } finally { await access.recheckDelivery(deps.prisma) }
}

/** Take the one in-flight slot for this exact input, or nothing when no call is needed. */
const claimSuggestion = (deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  receiptId: string, retry: boolean) => inBook(deps, actor, async (tx, scope, userId) => {
  const subject = await loadSubject(tx, deps, scope, receiptId)
  const { bookId, model, inputHash, saved } = subject
  if (!subject.editable || subject.applied || subject.blocked || !model || !inputHash
    || subject.current && !(retry && saved?.state === 'failed')) return null
  const key = { bookId, receiptId: subject.receipt.id, inputHash }
  const requestedAt = new Date()
  const claimed = { state: 'running', categoryId: null, reason: null, readFacts: Prisma.DbNull,
    provider: model.provider, model: model.model, requestedBy: userId, requestedAt }
  await tx.financeCashReceiptSuggestion.upsert({ where: { bookId_receiptId_inputHash: key },
    create: { ...key, ...claimed }, update: claimed })
  return { fence: { ...key, state: 'running', requestedAt }, scope, receipt: subject.receipt,
    categories: subject.categories, model }
})
type Claim = NonNullable<Awaited<ReturnType<typeof claimSuggestion>>>

async function readClaimed(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  { scope, receipt, categories, model }: Claim): Promise<ReceiptReading> {
  const { original } = await readCashReceiptOriginal(deps.prisma, scope, receipt.id, deps.fileService)
  const attribution = { ...attributionFromActorContext(actor, { systemComponent: SYSTEM_COMPONENT }),
    teamId: scope.teamId }
  const facts = { description: receipt.label, supplier: receipt.supplier?.name ?? null, categories }
  let input: ReceiptReaderInput
  if (receipt.mime.startsWith('image/')) {
    input = { ...facts, image: { mime: receipt.mime, dataBase64: original.toString('base64') } }
  } else {
    const text = await readPdfDocumentText(original, { maxPages: PDF_PAGES, ocr: { attribution,
      ledgerIdentity: deps.ledgerIdentity, toolCallId: SYSTEM_COMPONENT + ':' + receipt.id } })
    if (!text) return unreadableReceipt
    input = { ...facts, text }
  }
  const answer = await organisationChatJson({
    ...deps, ...model, attribution, systemComponent: SYSTEM_COMPONENT, teamId: scope.teamId,
    messages: receiptReaderMessages(input), maxTokens: 4_000, temperature: 0,
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  })
  return receiptReading(input, answer)
}

/**
 * Ask the team's model to read an uncategorised receipt, once per exact input.
 * The outcome is saved for a person to accept or correct; nothing is applied.
 */
export async function suggestCashReceiptCategory(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  receiptId: string, retry: boolean) {
  const claim = await claimSuggestion(deps, actor, receiptId, retry)
  if (!claim) return
  let reading: ReceiptReading | null = null
  try {
    reading = await readClaimed(deps, actor, claim)
  } catch (error) {
    if (isCreditsExhaustedError(error)) {
      // Nothing was read, so the receipt is free to be asked about again once the team has credits.
      await deps.prisma.financeCashReceiptSuggestion.deleteMany({ where: claim.fence })
      throw new FinanceCashError('receipt_credits')
    }
    deps.logger.warn({ err: error, receiptId }, 'finance receipt reading failed')
  }
  // The model may have taken minutes: the person's right to save is checked again, and a
  // claim somebody else has since taken over is left to them.
  await inBook(deps, actor, tx => tx.financeCashReceiptSuggestion.updateMany({ where: claim.fence,
    data: reading ? { state: reading.state, categoryId: reading.categoryId, reason: reading.reason,
      readFacts: reading.read ?? Prisma.DbNull } : { state: 'failed' } }))
}
