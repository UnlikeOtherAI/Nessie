import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FINANCE_RECEIPT_SUGGESTION_CLAIM_MS, FinanceCashReceiptCategorySchema,
  type FinanceReceiptSuggestionBlock } from '@nessie/schemas/finance-cash-receipt-category'
import { attributionFromActorContext, isCreditsExhaustedError, isLedgerEndpoint,
  type createModelClient, type FileService, type LedgerIdentityService } from '@nessie/runtime'
import { resolveOrganisationModel } from '@nessie/team-admin'
import { readPdfDocumentText } from '@nessie/worker/attachment-content'
import type { PreparedFinanceNativeAccess } from '../finance-native-access.js'
import { prepareCashActions } from './command-book.js'
import { organisationChatJson } from '../organisation-model-call.js'
import { activeExpenseCategories } from './receipt-category.js'
import { canUseFinanceCashAction } from './service.js'
import { FINANCE_RECEIPT_READER, receiptReaderMessages, receiptReading, unreadableReceipt,
  type ReceiptReaderInput, type ReceiptReading } from './receipt-reader.js'
import { readCashReceiptOriginal } from './receipts.js'
import { receiptModelConfig, receiptModelReadsImages } from './receipt-model.js'
import { receiptOcrAvailable, receiptPhotoPdf } from './receipt-ocr.js'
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
    model: resolution.model, residency: resolution.residency,
    effort: resolution.kind === 'assigned' ? resolution.effort : 'none' as const } : null
  let blocked: FinanceReceiptSuggestionBlock | null = null
  if (!categories.length) blocked = 'no_categories'
  else if (!model) blocked = 'no_model'
  const expense = receipt.entries[0]
  const appliedIds = expense ? expense.classification?.categoryIds ?? []
    : receipt.categoryId ? [receipt.categoryId] : []
  const split = appliedIds.length > 1
  const applied = appliedIds.length === 1 ? await db.financeCashLabel.findUnique({
    where: { bookId_id: { bookId, id: appliedIds[0]! } }, select: { id: true, name: true, archived: true },
  }) : null
  const inputHash = model ? createHash('sha256').update(JSON.stringify([FINANCE_RECEIPT_READER,
    receipt.originalSha256, receipt.label, receipt.supplier?.name ?? null, categories,
    model.provider, model.model, model.effort, model.residency])).digest('hex') : null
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

type Subject = Awaited<ReturnType<typeof loadSubject>>
const photoMime = (mime: string) => mime === 'image/jpeg' || mime === 'image/png' ? mime : null
async function readPlan(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext, subject: Subject,
  allowImageProcessing = true) {
  const { model, receipt } = subject
  if (!model || subject.blocked) return null
  const maySendImages = allowImageProcessing && actor.actor.actorType === 'user'
    && !actor.actionContext.agentCredentialId && !actor.actionContext.agentId
  const signed = Boolean(actor.actionContext.uoaIdentity && deps.ledgerIdentity)
  const canOcr = receiptOcrAvailable(model.residency, deps.ledgerIdentity,
    maySendImages && signed)
  const mime = photoMime(receipt.mime)
  if (!mime) return { kind: 'pdf', canOcr } as const
  if (!maySendImages || isLedgerEndpoint(deps.config.baseUrl) && !signed) return null
  if (await receiptModelReadsImages(receiptModelConfig(deps.config, model), model.model)) {
    return { kind: 'vision', mime } as const
  }
  return canOcr ? { kind: 'photo-ocr', mime } as const : null
}

export async function readCashReceiptCategory(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  receiptId: string, mayChange = true) {
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  const [edit, post] = mayChange ? await Promise.all([
    canUseFinanceCashAction(deps.prisma, actor, 'edit'), canUseFinanceCashAction(deps.prisma, actor, 'create'),
  ]) : [false, false]
  const subject = await deps.prisma.$transaction(tx => loadSubject(tx, deps, scope, receiptId),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const { saved, receipt, editable } = subject
  const write = edit && (!subject.entryId || post)
  const maySuggest = edit && editable && !subject.applied
  const blocked = maySuggest && !subject.blocked && !await readPlan(deps, actor, subject)
    ? 'model_cannot_read_images' : subject.blocked
  return FinanceCashReceiptCategorySchema.parse({
    ...scope, receiptId: receipt.id, revision: receipt.revision, write,
    applied: subject.applied, entryId: subject.entryId, split: subject.split,
    editable: write && editable, categories: write && editable ? subject.categories : [],
    blocked: editable ? blocked : null,
    suggestion: saved && { state: saved.state, category: saved.category, reason: saved.reason,
      read: saved.readFacts, requestedAt: saved.requestedAt.toISOString(), current: subject.current },
  })
}

/** One locked step of a suggestion, under the person's current right to change the cash book. */
async function inBook<T>(deps: ReceiptSuggestionDeps, accesses: readonly PreparedFinanceNativeAccess[],
  work: (tx: Db, scope: Scope, userId: string) => Promise<T>) {
  const { organizationId, teamId, sponsorUserId } = accesses[0]!
  try {
    return await deps.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
      for (const access of accesses) await access.lockForCommit(tx)
      for (const access of accesses) await access.consume(tx)
      const result = await work(tx, { organizationId, teamId }, sponsorUserId)
      for (const access of accesses) await access.consume(tx)
      return result
    }, { timeout: 30000 })
  } finally { for (const access of accesses) await access.recheckDelivery(deps.prisma) }
}

/** Take the one in-flight slot for this exact input, or nothing when no call is needed. */
const claimSuggestion = (deps: ReceiptSuggestionDeps, accesses: readonly PreparedFinanceNativeAccess[],
  receiptId: string, expected: Subject, retry: boolean) => inBook(deps, accesses, async (tx, scope, userId) => {
  const subject = await loadSubject(tx, deps, scope, receiptId)
  const { bookId, model, inputHash, saved } = subject
  if (!subject.editable || subject.applied || subject.blocked || !model || !inputHash
    || inputHash !== expected.inputHash || subject.receipt.revision !== expected.receipt.revision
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
type ReadPlan = NonNullable<Awaited<ReturnType<typeof readPlan>>>

const stillCurrent = (claim: Claim, subject: Subject) => subject.editable && !subject.applied && !subject.blocked
  && subject.inputHash === claim.fence.inputHash && subject.receipt.revision === claim.receipt.revision

async function readClaimed(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  { scope, receipt, categories, model }: Claim, plan: ReadPlan, recheck: () => Promise<void>): Promise<ReceiptReading> {
  const signal = AbortSignal.timeout(CALL_TIMEOUT_MS)
  await recheck()
  const { original } = await readCashReceiptOriginal(deps.prisma, scope, receipt.id, deps.fileService)
  await recheck()
  const attribution = { ...attributionFromActorContext(actor, { systemComponent: SYSTEM_COMPONENT }),
    teamId: scope.teamId }
  const facts = { description: receipt.label, supplier: receipt.supplier?.name ?? null, categories }
  let input: ReceiptReaderInput
  if (plan.kind === 'vision') {
    input = { ...facts, image: { mime: plan.mime, dataBase64: original.toString('base64') } }
  } else {
    const photo = plan.kind === 'photo-ocr'
    const source = photo ? await receiptPhotoPdf(original, plan.mime) : original
    const text = await readPdfDocumentText(source, { maxPages: photo ? 1 : PDF_PAGES,
      ...(photo || plan.canOcr ? { ocr: { attribution, ledgerIdentity: deps.ledgerIdentity,
        toolCallId: SYSTEM_COMPONENT + ':' + receipt.id, beforeDispatch: recheck, signal } } : {}) })
    if (!text) return unreadableReceipt
    input = { ...facts, text }
  }
  const config = receiptModelConfig(deps.config, model)
  if (plan.kind === 'vision' && !await receiptModelReadsImages(config, model.model)) throw new FinanceCashError('conflict')
  await recheck()
  signal.throwIfAborted()
  const answer = await organisationChatJson({
    ...deps, ...model, config, attribution,
    systemComponent: SYSTEM_COMPONENT, teamId: scope.teamId,
    messages: receiptReaderMessages(input), maxTokens: 4_000, temperature: 0,
    signal,
  })
  return receiptReading(input, answer)
}

/**
 * Ask the team's model to read an uncategorised receipt, once per exact input.
 * The outcome is saved for a person to accept or correct; nothing is applied.
 */
export async function suggestCashReceiptCategory(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  receiptId: string, retry: boolean, allowImageProcessing = false) {
  const accesses = await prepareCashActions(deps.prisma, actor, ['view', 'edit'])
  const { organizationId, teamId } = accesses[0]!
  const scope = { organizationId, teamId }
  const expected = await loadSubject(deps.prisma, deps, scope, receiptId)
  if (!expected.editable || expected.applied || expected.current && !(retry && expected.saved?.state === 'failed')) return
  const plan = await readPlan(deps, actor, expected, allowImageProcessing)
  if (!plan) return
  const claim = await claimSuggestion(deps, accesses, receiptId, expected, retry)
  if (!claim) return
  let reading: ReceiptReading | null = null
  try {
    reading = await readClaimed(deps, actor, claim, plan, async () => {
      const subject = await loadSubject(deps.prisma, deps, scope, receiptId)
      if (!stillCurrent(claim, subject) || !await deps.prisma.financeCashReceiptSuggestion.findFirst({
        where: claim.fence, select: { requestedAt: true },
      })) throw new FinanceCashError('conflict')
      for (const access of accesses) await access.recheckDelivery(deps.prisma)
    })
  } catch (error) {
    if (isCreditsExhaustedError(error)) {
      // Nothing was read, so the receipt is free to be asked about again once the team has credits.
      await inBook(deps, accesses, tx => tx.financeCashReceiptSuggestion.deleteMany({ where: claim.fence }))
      throw new FinanceCashError('receipt_credits')
    }
    deps.logger.warn({ receiptId, errorName: error instanceof Error ? error.name : 'Error' }, 'finance receipt reading failed')
  }
  // The model may have taken minutes: the person's right to save is checked again, and a
  // claim somebody else has since taken over is left to them.
  await inBook(deps, accesses, async tx => {
    if (!stillCurrent(claim, await loadSubject(tx, deps, scope, receiptId))) {
      await tx.financeCashReceiptSuggestion.deleteMany({ where: claim.fence })
      return
    }
    await tx.financeCashReceiptSuggestion.updateMany({ where: claim.fence,
      data: reading ? { state: reading.state, categoryId: reading.categoryId, reason: reading.reason,
        readFacts: reading.read ?? Prisma.DbNull } : { state: 'failed' } })
  })
}
