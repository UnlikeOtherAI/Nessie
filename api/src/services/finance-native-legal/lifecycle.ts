import { z } from 'zod'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext, FinanceNativeReceipt } from '@nessie/schemas'
import {
  FinanceNativeLegalFinalizeSchema, FinanceNativeLegalReadSchema, FinanceNativeLegalRecordCommandSchema,
  type FinanceNativeLegalTarget
} from '@nessie/schemas/finance-native-legal'
import { defaultInvoiceLocaleForCountry } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { deepCrmConnectionFor } from '../comms/customer-provider-resolution.js'
import type { CrmProfileDeps } from '../comms/crm-records/access.js'
import { createFinanceClientService } from '../finance-clients/service.js'
import { createFinanceNativeArtifactService, FinanceNativeArtifactReceiptSchema } from '../finance-native-artifacts/index.js'
import { loadArtifactInput, recheckArtifactSources } from '../finance-native-artifacts/source.js'
import { loadPreparedDocument, type PreparationQuery } from '../finance-native-artifacts/prepared-document.js'
import { financeNativeAttribution } from '../finance-native-core/transaction.js'
import { financeNativeHash } from '../finance-native-core/index.js'
import { withFinanceNativeRead, type FinanceNativeRuntime } from '../finance-native-access.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'
import { capturePreparedSources, recheckPreparedSources } from '../finance-native-issue/index.js'
import { recheckFinancialFinalization } from '../finance-native-credit/index.js'
import { fenceFinanceLegalOriginal } from './custody.js'
import { consumeRetainedLegalCustody, requireFrozenArtifact } from './frozen-artifact.js'
import { FinanceNativeLegalError, refuseLegal } from './errors.js'
import { isSmtpLegalSource, type FinanceSmtpReceiptEvidence } from './smtp-receipt.js'
import { finalizeFinanceNativeLegalDocument, type FinanceNativeLegalFinalizationDependencies } from './finalization.js'
import { recordFinanceNativeLegalEvidence } from './record.js'
import { prepareLegalEvidence } from './evidence.js'
import { readFinanceNativeLegalEvidence } from './read.js'

const Query = z.object({ ledgerId: z.string().uuid(), documentId: z.string().uuid(), kind: z.enum(['invoice', 'credit']) }).strict()
type Target = Extract<FinanceNativeLegalTarget, { kind: 'document' }>
type SourceCheck = FinanceNativeLegalFinalizationDependencies['recheckPreparedSources']
class NeedsSourceCapture extends FinanceNativeLegalError {
  constructor(readonly prepared: Parameters<SourceCheck>[1]) { super('source_unavailable') }
}

/** A committed key recovers first. A new effect obtains its provider observations outside the ledger lock. */
async function withPreparedSources<T>(crm: CrmProfileDeps, actor: AuthorizedActionContext,
  runtime: FinanceNativeRuntime | undefined,
  execute: (check: SourceCheck) => Promise<T>): Promise<T> {
  let prepared: Parameters<SourceCheck>[1]
  try { return await execute(async (_context, command) => { throw new NeedsSourceCapture(command) }) }
  catch (error) {
    if (!(error instanceof NeedsSourceCapture)) throw error
    prepared = error.prepared
  }
  let capture: Awaited<ReturnType<typeof capturePreparedSources>>
  try { capture = await capturePreparedSources(crm.prisma, actor, prepared, crm, runtime) }
  catch (error) { return execute(async () => { throw error }) }
  return execute((context, command) => recheckPreparedSources(context, command, crm, capture))
}

type LifecycleDeps = Parameters<typeof deepCrmConnectionFor>[0] & Pick<CrmProfileDeps, 'prisma' | 'encryptionKeyRing'> & {
  fileService: FileService
}
export function createFinanceDocumentLifecycle(deps: LifecycleDeps, smtp?: FinanceSmtpReceiptEvidence) {
  return financeDocumentLifecycleFor({
    prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing), deepCrm: deepCrmConnectionFor(deps)
  }, deps.fileService, smtp)
}

export function financeDocumentLifecycleFor(crm: CrmProfileDeps, files: FileService,
  smtp?: FinanceSmtpReceiptEvidence) {
  const db = crm.prisma
  const sourceDeps = { prisma: db, clients: createFinanceClientService(crm), fileService: files, smtp }
  const legal = {
    files, smtp, fenceOriginalSource: fenceFinanceLegalOriginal,
    requireFrozenArtifact: async (ctx: Parameters<typeof requireFrozenArtifact>[0], id: string,
      artifact: Parameters<typeof requireFrozenArtifact>[3]) => {
        await requireFrozenArtifact(ctx, files, id, artifact) }
  }
  const readPreparation = async (actor: AuthorizedActionContext, raw: PreparationQuery,
    runtime?: FinanceNativeRuntime) => {
    const query = Query.parse(raw)
    return withFinanceNativeRead(db, actor, query.kind === 'credit' ? 'finance_credit' : 'finance_invoice', async current => {
      const original = await loadPreparedDocument(db, current, query)
      const input = await loadArtifactInput(sourceDeps, current, { ...query, locale: 'en-GB', format: 'html' })
      const rows = await db.$queryRaw<unknown[]>`SELECT a.id AS "artifactId",a.document_id AS "documentId",
        a.document_version AS "documentVersion",a.render_version AS "renderVersion",a.input_hash AS "inputHash",
        o.format,o.sha256,o.byte_length AS "byteLength",'not_asserted' AS "customerAvailability"
        FROM finance_native_artifacts a JOIN finance_native_artifact_outputs o ON o.artifact_id=a.id
        JOIN finance_retained_files r ON r.attachment_id=o.attachment_id AND r.sha256=o.sha256 AND r.holder_id=a.id
        WHERE a.document_id=${query.documentId}::uuid AND a.ledger_id=${query.ledgerId}::uuid
        ORDER BY a.created_at,o.format`
      const state = await recheckArtifactSources(sourceDeps, current, input, runtime)
      return {
        preparation: original.preparation, preparedCommand: original.preparedCommand,
        number: original.document.number, issueDate: original.document.issueDate,
        economicDebtorHash: financeNativeHash(original.document.economicDebtor),
        issuingCountryCode: original.issue.issuer.issuingCountryCode,
        documentLocale: input.render.legalSource.appearance?.documentLocale
          ?? defaultInvoiceLocaleForCountry(original.issue.issuer.issuingCountryCode),
        responsibilityReference: original.issue.facts.accountingResponsibilityReference,
        responsibleSubject: financeNativeAttribution(current).humanSubject, state,
        artifacts: rows.map(row => FinanceNativeArtifactReceiptSchema.parse(row))
      }
    }, runtime)
  }
  const checkedState = async (actor: AuthorizedActionContext,
    input: { ledgerId: string; target: Target }, runtime?: FinanceNativeRuntime) => {
    const read = await readPreparation(actor, {
      ledgerId: input.ledgerId, documentId: input.target.documentId,
      kind: input.target.documentKind
    }, runtime)
    if (financeNativeHash(input.target) !== financeNativeHash(read.preparation.target)) return refuseLegal('not_found')
    return read.state
  }
  const record = (actor: AuthorizedActionContext, raw: unknown, mailbox: boolean, runtime?: FinanceNativeRuntime,
    approval?: FinanceProposalCommit<FinanceNativeReceipt>) => {
    const command = FinanceNativeLegalRecordCommandSchema.parse(raw)
    if (isSmtpLegalSource(command.evidence) !== mailbox || mailbox && !smtp) return refuseLegal('unsupported')
    return withPreparedSources(crm, actor, runtime, check => recordFinanceNativeLegalEvidence(db, actor, command,
      { ...legal, recheckDocumentSources: check }, runtime, approval))
  }
  return {
    artifacts: createFinanceNativeArtifactService(sourceDeps), readPreparation, readState: checkedState,
    readEvidence: async (actor: AuthorizedActionContext, input: unknown, runtime?: FinanceNativeRuntime) => {
      const q = FinanceNativeLegalReadSchema.parse(input)
      if (q.target.kind === 'document') await checkedState(actor, { ledgerId: q.ledgerId, target: q.target }, runtime)
      return readFinanceNativeLegalEvidence(db, actor, q, runtime, smtp)
    },
    reviewLegalOriginal: async (actor: AuthorizedActionContext, input: unknown) => {
      const command = FinanceNativeLegalRecordCommandSchema.parse(input)
      const { statement, evidence, ledgerId } = command
      const { target } = statement
      if (statement.kind === 'responsibility' || evidence.source.kind !== 'ticket'
        || target.kind !== 'document') return refuseLegal('unsupported')
      const document = await readPreparation(actor, {
        ledgerId, documentId: target.documentId, kind: target.documentKind,
      })
      if (financeNativeHash(document.preparation.target) !== financeNativeHash(target)) return refuseLegal('not_found')
      if (statement.kind === 'availability' && !document.artifacts.some(row => row.format === 'pdf'
        && row.artifactId === statement.artifact.id && row.documentVersion === statement.artifact.version
        && row.sha256 === statement.artifact.sha256)) return refuseLegal('artifact_unavailable')
      await prepareLegalEvidence(db, files, actor, evidence, statement)
    },
    record: (actor: AuthorizedActionContext, input: unknown, runtime?: FinanceNativeRuntime,
      approval?: FinanceProposalCommit<FinanceNativeReceipt>) => record(actor, input, false, runtime, approval),
    recordSmtpReceipt: (actor: AuthorizedActionContext, input: unknown, runtime?: FinanceNativeRuntime) =>
      record(actor, input, true, runtime),
    finalize: async (actor: AuthorizedActionContext, input: unknown, runtime?: FinanceNativeRuntime,
      approval?: FinanceProposalCommit<FinanceNativeReceipt>) => {
      const command = FinanceNativeLegalFinalizeSchema.parse(input)
      let attachment: string | undefined
      return withPreparedSources(crm, actor, runtime, check => finalizeFinanceNativeLegalDocument(db, actor, command, {
        ...legal, recheckFinancialFinalization, recheckPreparedSources: check,
        requireFrozenArtifact: async (ctx, id, selected) => {
          attachment = (await requireFrozenArtifact(ctx, files, id, selected)).attachmentId },
        consumeRetainedLegalCustody: async (ctx, id, retention, history) => {
          if (!attachment) return refuseLegal('artifact_unavailable')
          await consumeRetainedLegalCustody(ctx, id, attachment, retention, history, smtp)
        }
      }, runtime, approval))
    }
  }
}
