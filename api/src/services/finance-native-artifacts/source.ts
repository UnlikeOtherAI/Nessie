import type { PrismaClient } from '@prisma/client'
import { canonicalExecutorJson, type AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeDocumentEvidenceSchema } from '@nessie/schemas/finance-native-operations'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { financeNativeLegalRenderSource } from '../finance-native-core/rendering.js'
import { createFinanceNativeReadService } from '../finance-native-read/index.js'
import { financeDraftFields } from '../finance-drafts/content.js'
import { requireFinanceDraftFile } from '../finance-drafts/files.js'
import type { createFinanceClientService } from '../finance-clients/service.js'
import { FINANCE_NATIVE_RENDER_VERSION } from '../finance-native-render/contract.js'
import { readFinanceNativeArtifactSourceFiles } from './original-files.js'
import { FinanceNativeArtifactInputSchema, refuseArtifact, type FinanceNativeArtifactInput,
  type FinanceNativeArtifactStoredInput,
  type FinanceNativeArtifactPrepare } from './contract.js'

export type ArtifactSourceDeps = { prisma: PrismaClient;
  clients?: Pick<ReturnType<typeof createFinanceClientService>, 'resolve'> }
/** Reads the original event prefix, so a later display association cannot alter a frozen artifact. */
export async function loadArtifactInput(deps: ArtifactSourceDeps, actor: AuthorizedActionContext,
  query: FinanceNativeArtifactPrepare): Promise<FinanceNativeArtifactInput> {
  const op = await deps.prisma.financeNativeDocument.findFirst({ where: { id: query.documentId,
    ledgerId: query.ledgerId, kind: query.kind, operation: { ledger: {
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! } } },
    select: { operation: { select: { event: { select: { sequence: true } } } } } })
  if (!op?.operation.event) return refuseArtifact('not_found')
  const read = await createFinanceNativeReadService(deps.prisma).getDocument(actor, {
    snapshot: { ledgerId: query.ledgerId, throughSequence: op.operation.event.sequence.toString() },
    documentId: query.documentId, kind: query.kind })
  const evidence = await deps.prisma.financeNativeDocumentEvidence.findFirst({ where: {
    ledgerId: query.ledgerId, documentId: query.documentId } })
  if (!evidence) return refuseArtifact('source_unavailable')
  const legalSource = financeNativeLegalRenderSource(read.document.value, FinanceNativeDocumentEvidenceSchema.parse({
    documentId: evidence.documentId, operationId: evidence.operationId, rules: evidence.rules,
    evidenceHash: evidence.evidenceHash,
    minimumRetainThrough: evidence.minimumRetainThrough.toISOString().slice(0, 10),
    legalHold: evidence.legalHold, preparation: evidence.preparation }))
  const files = await readFinanceNativeArtifactSourceFiles(deps.prisma, query.ledgerId, query.documentId)
  return FinanceNativeArtifactInputSchema.parse({ render: { renderVersion: FINANCE_NATIVE_RENDER_VERSION,
    locale: query.locale, legalSource }, files })
}
/** Reopening checks the original source ACL. Historical text never changes to today's CRM value. */
export async function recheckArtifactSources(deps: ArtifactSourceDeps, actor: AuthorizedActionContext,
  input: FinanceNativeArtifactStoredInput): Promise<void> {
  const source = input.render.legalSource
  const contents = [source.document.content,
    ...(source.legalEvidence.rules.kind === 'credit' ? [source.legalEvidence.rules.input.original.draft] : [])]
  const seen = new Set<string>()
  for (const content of contents) for (const { field } of financeDraftFields(content)) {
    if (field.source.kind !== 'crm') continue
    const key = canonicalExecutorJson(field.source.reference)
    if (seen.has(key)) continue
    if (!deps.clients) return refuseArtifact('source_unavailable')
    await deps.clients.resolve(actor, field.source.reference)
    seen.add(key)
  }
  for (const content of contents) for (const { field } of financeDraftFields(content)) {
    if (field.source.kind !== 'file') continue
    const attachmentId = field.source.attachmentId
    if (!input.files.some(pin => pin.attachmentId === attachmentId)) return refuseArtifact('source_unavailable')
  }
  for (const pin of input.files) {
    const file = await requireFinanceDraftFile(deps.prisma, actor, pin.attachmentId, pin.source)
    if (file.storageKey !== pin.storageKey || file.sizeBytes.toString() !== pin.sizeBytes)
      return refuseArtifact('source_unavailable')
  }
  const expectedIds = new Set(contents.flatMap(content => content.evidence.map(file => file.attachmentId)))
  if (expectedIds.size !== input.files.length || input.files.some(pin => !expectedIds.has(pin.attachmentId)))
    return refuseArtifact('source_unavailable')
}
export const artifactInputHash = (input: FinanceNativeArtifactStoredInput): string => financeNativeHash(input)
