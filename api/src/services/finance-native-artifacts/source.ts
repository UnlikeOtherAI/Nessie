import type { FinanceNativeRuntime } from '../finance-native-access.js'
import type { FinanceSmtpReceiptEvidence } from '../finance-native-legal/smtp-receipt.js'
import type { PrismaClient } from '@prisma/client'
import { canonicalExecutorJson, type AuthorizedActionContext } from '@nessie/schemas'
import { plainTicketSource, fenceFinanceLegalOriginal } from '../finance-native-legal/custody.js'
import { readFinanceNativeLegalDocumentState } from '../finance-native-legal/read.js'
import type { Prisma } from '@prisma/client'
import { loadPreparedDocument } from './prepared-document.js'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { financeNativeLegalRenderSource } from '../finance-native-core/rendering.js'
import { financeDraftFields, financeDraftParties } from '../finance-drafts/content.js'
import { requireFinanceDraftFile } from '../finance-drafts/files.js'
import type { createFinanceClientService } from '../finance-clients/service.js'
import { FinanceInvoiceAppearanceSchema } from '@nessie/schemas/finance-invoice-appearance'
import { defaultInvoiceLocaleForCountry } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { FINANCE_NATIVE_RENDER_VERSION } from '../finance-native-render/contract.js'
import { readFinanceNativeArtifactSourceFiles } from './original-files.js'
import { FinanceNativeArtifactInputSchema, refuseArtifact, type FinanceNativeArtifactInput,
  type FinanceNativeArtifactStoredInput,
  type FinanceNativeArtifactPrepare } from './contract.js'

export type ArtifactSourceDeps = { prisma: PrismaClient; smtp?: FinanceSmtpReceiptEvidence;
  clients?: Pick<ReturnType<typeof createFinanceClientService>, 'resolve'> }
/** Reads the original event prefix, so a later display association cannot alter a frozen artifact. */
export async function loadArtifactInput(deps: ArtifactSourceDeps, actor: AuthorizedActionContext,
  query: FinanceNativeArtifactPrepare): Promise<FinanceNativeArtifactInput> {
  const original = await loadPreparedDocument(deps.prisma, actor, query)
  const legalSource = financeNativeLegalRenderSource(original.document, original.evidence)
  const issuerRef = original.document.authority.issuer
  const issuerVersion = await deps.prisma.financeNativeIssuerVersion.findFirst({
    where: {
      ledgerId: query.ledgerId,
      issuerId: issuerRef.issuerId,
      version: issuerRef.configurationVersion,
    },
    select: { appearance: true },
  })
  const appearance = issuerVersion?.appearance !== null && issuerVersion?.appearance !== undefined
    ? FinanceInvoiceAppearanceSchema.parse(issuerVersion.appearance)
    : undefined
  // Issue-time historical issuer appearance locale is authoritative; caller locale only applies
  // to legacy v1 versions without appearance.
  const effectiveLocale = appearance?.documentLocale
    ?? query.locale
    ?? defaultInvoiceLocaleForCountry(original.document.issuerConfiguration.issuingCountryCode)
  const files = await readFinanceNativeArtifactSourceFiles(deps.prisma, query.ledgerId, query.documentId)
  return FinanceNativeArtifactInputSchema.parse({
    render: {
      renderVersion: FINANCE_NATIVE_RENDER_VERSION,
      locale: effectiveLocale,
      legalSource: {
        ...legalSource,
        ...(appearance !== undefined ? { appearance } : {}),
      },
    },
    files,
  })
}
/** Reopening checks the original source ACL. Historical text never changes to today's CRM value. */
export async function recheckArtifactSources(deps: ArtifactSourceDeps, actor: AuthorizedActionContext,
  input: FinanceNativeArtifactStoredInput, runtime?: FinanceNativeRuntime) {
  const source = input.render.legalSource
  const ledger = source.document.authority.ledger
  if (ledger.kind !== 'native') return refuseArtifact('source_unavailable')
  const contents = [source.document.content,
    ...(source.legalEvidence.rules.kind === 'credit' ? [source.legalEvidence.rules.input.original.draft] : [])]
  const seen = new Set<string>()
  for (const content of contents) for (const party of financeDraftParties(content)) {
    const key = canonicalExecutorJson(party.reference)
    if (seen.has(key)) continue
    if (!deps.clients) return refuseArtifact('source_unavailable')
    const resolved = await deps.clients.resolve(actor, party.reference)
    if (canonicalExecutorJson(resolved.client.reference) !== key) return refuseArtifact('source_unavailable')
    seen.add(key)
  }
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
    if (pin.source.kind !== 'ticket' || !await plainTicketSource(deps.prisma,file.id)
      || file.storageKey !== pin.storageKey || file.sizeBytes.toString() !== pin.sizeBytes)
      return refuseArtifact('source_unavailable')
  }
  const expectedIds = new Set(contents.flatMap(content => content.evidence.map(file => file.attachmentId)))
  if (expectedIds.size !== input.files.length || input.files.some(pin => !expectedIds.has(pin.attachmentId)))
    return refuseArtifact('source_unavailable')
  return readFinanceNativeLegalDocumentState(deps.prisma,actor,{ ledgerId:ledger.ledgerId,
    target:{kind:'document', documentKind:source.document.kind,version:1,
      documentId:source.document.id,evidenceHash:source.document.evidenceHash} }, runtime, deps.smtp)
}
export async function fenceArtifactTicketSources(tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  input: FinanceNativeArtifactStoredInput) {
  if (!actor.tenant.teamId) return refuseArtifact('source_unavailable')
  for (const pin of input.files) await fenceFinanceLegalOriginal({tx, actor,teamId:actor.tenant.teamId,
    organizationId:actor.tenant.organizationId},pin)
}
export const artifactInputHash = (input: FinanceNativeArtifactStoredInput): string => financeNativeHash(input)
