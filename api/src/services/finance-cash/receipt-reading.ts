import type { Prisma, PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { attributionFromActorContext, isLedgerEndpoint, type createModelClient, type LedgerIdentityService, type FileService } from '@nessie/runtime'
import { resolveOrganisationModel } from '@nessie/team-admin'
import { readPdfDocumentText } from '@nessie/worker/attachment-content'
import { organisationChatJson } from '../organisation-model-call.js'
import { receiptReaderMessages, receiptReading, unreadableReceipt, type ReceiptReaderInput, type ReceiptReading } from './receipt-reader.js'
import { receiptModelConfig, receiptModelReadsImages } from './receipt-model.js'
import { receiptOcrAvailable, receiptPhotoPdf } from './receipt-ocr.js'
import { FinanceCashError } from './values.js'

const CALL_TIMEOUT_MS = 120_000
const PDF_PAGES = 5
type Scope = { organizationId: string; teamId: string }
export type ReceiptSuggestionDeps = {
  prisma: PrismaClient
  fileService: FileService
  config: ModelConfig
  ledgerIdentity: LedgerIdentityService | null
  logger: { warn: (bindings: unknown, message: string) => void }
  /** Test seam; production always uses the egress-pinned runtime client. */
  createClient?: typeof createModelClient
}

export async function resolveReceiptModel(db: Prisma.TransactionClient, config: ModelConfig, scope: Scope) {
  const resolution = config.apiKey ? await resolveOrganisationModel(db, {
    // The team's own reading, not an agent's tier: who may choose a level does not apply.
    config, levelAccess: 'ignore', ...scope, tier: 'medium',
  }) : null
  return resolution && resolution.kind !== 'unavailable' ? { provider: resolution.provider,
    model: resolution.model, residency: resolution.residency,
    effort: resolution.kind === 'assigned' ? resolution.effort : 'none' as const } : null
}
type ReceiptModel = NonNullable<Awaited<ReturnType<typeof resolveReceiptModel>>>

const photoMime = (mime: string) => mime === 'image/jpeg' || mime === 'image/png' ? mime : null
export async function receiptReadPlan(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  model: ReceiptModel | null, originalMime: string, allowImageProcessing = true) {
  if (!model || originalMime !== 'application/pdf' && !photoMime(originalMime)) return null
  const maySendImages = allowImageProcessing && actor.actor.actorType === 'user'
    && !actor.actionContext.agentCredentialId && !actor.actionContext.agentId
  const signed = Boolean(actor.actionContext.uoaIdentity && deps.ledgerIdentity)
  const canOcr = receiptOcrAvailable(model.residency, deps.ledgerIdentity,
    maySendImages && signed)
  const mime = photoMime(originalMime)
  if (!mime) return { kind: 'pdf', canOcr } as const
  if (!maySendImages || isLedgerEndpoint(deps.config.baseUrl) && !signed) return null
  if (await receiptModelReadsImages(receiptModelConfig(deps.config, model), model.model)) {
    return { kind: 'vision', mime } as const
  }
  return canOcr ? { kind: 'photo-ocr', mime } as const : null
}

type ReadPlan = NonNullable<Awaited<ReturnType<typeof receiptReadPlan>>>
export async function readReceiptSource(deps: ReceiptSuggestionDeps, actor: AuthorizedActionContext,
  scope: Scope, model: ReceiptModel, plan: ReadPlan, original: Buffer, sourceId: string, component: string,
  facts: Pick<ReceiptReaderInput, 'description' | 'supplier' | 'categories'>,
  recheck: () => Promise<void>): Promise<ReceiptReading> {
  const signal = AbortSignal.timeout(CALL_TIMEOUT_MS)
  await recheck()
  const attribution = { ...attributionFromActorContext(actor, { systemComponent: component }),
    teamId: scope.teamId }
  let input: ReceiptReaderInput
  if (plan.kind === 'vision') {
    input = { ...facts, image: { mime: plan.mime, dataBase64: original.toString('base64') } }
  } else {
    const photo = plan.kind === 'photo-ocr'
    const source = photo ? await receiptPhotoPdf(original, plan.mime) : original
    const text = await readPdfDocumentText(source, { maxPages: photo ? 1 : PDF_PAGES,
      ...(photo || plan.canOcr ? { ocr: { attribution, ledgerIdentity: deps.ledgerIdentity,
        toolCallId: component + ':' + sourceId, beforeDispatch: recheck, signal } } : {}) })
    if (!text) return unreadableReceipt
    input = { ...facts, text }
  }
  const config = receiptModelConfig(deps.config, model)
  if (plan.kind === 'vision' && !await receiptModelReadsImages(config, model.model)) throw new FinanceCashError('conflict')
  await recheck()
  signal.throwIfAborted()
  const answer = await organisationChatJson({
    ...deps, ...model, config, attribution,
    systemComponent: component, teamId: scope.teamId,
    messages: receiptReaderMessages(input), maxTokens: 4_000, temperature: 0,
    signal,
  })
  return receiptReading(input, answer)
}
