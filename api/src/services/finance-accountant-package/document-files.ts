import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { AccountantPackageModel } from '@nessie/schemas/finance-cash-reports'
import { cashOriginalSha256 } from '../finance-cash/original.js'
import { fenceFinanceLegalOriginal, requireRetainedOriginal } from '../finance-native-legal/custody.js'
import { prepareSmtpReceiptEvidence, readSmtpReceiptEvidence, fenceSmtpReceiptEvidence } from '../finance-native-delivery/evidence.js'
import { loadArtifactInput, recheckArtifactSources, type ArtifactSourceDeps } from '../finance-native-artifacts/source.js'
import { FinanceCashError } from '../finance-cash/values.js'
import type { PackageEvidence } from './evidence.js'

type Source = 'invoices' | 'credits'
export type DocumentOriginal = { source: Source; id: string; attachmentId: string;
  filename: string; mime: string; bytes: Buffer }

/** A document view admits historical accounting fields. Each source file keeps its own holder and live ACL. */
export async function collectDocumentFiles(db: PrismaClient, actor: AuthorizedActionContext,
  model: AccountantPackageModel,
  data: PackageEvidence, clients: () => ArtifactSourceDeps['clients']) {
  const checks: Array<() => Promise<void>> = []
  const files = new Map<string, DocumentOriginal>()
  let bytes = 0
  const add = (file: DocumentOriginal) => {
    const key = file.id + '/' + file.attachmentId
    if (files.has(key)) return
    bytes += file.bytes.length
    if (bytes > 32 * 1024 * 1024) throw new FinanceCashError('invalid')
    files.set(key, file)
  }
  const ticket = async (source: Source, id: string, attachmentId: string, holderId: string, expected?: string,
    pin?: { storageKey: string; sizeBytes: string }) => {
    const ref = { attachmentId, source: { kind: 'ticket' as const, id: holderId } }
    const check = () => db.$transaction(async tx => {
      await fenceFinanceLegalOriginal({ tx, ...data.scope, actor }, ref)
      const file = await tx.financeRetainedFile.findUnique({ where: { attachmentId },
        select: { sha256: true,
          attachment: { select: { mime: true, filename: true, sizeBytes: true, storageKey: true } } } })
      if (!file || expected && file.sha256 !== expected || pin && (file.attachment.storageKey !== pin.storageKey
        || file.attachment.sizeBytes.toString() !== pin.sizeBytes)) throw new FinanceCashError('not_found')
      await requireRetainedOriginal(tx, actor, { ...ref, sha256: file.sha256 })
      return file
    })
    const file = await check()
    if (model.originals) {
      const retained = await db.financeRetainedFile.findFirst({ where: { attachmentId, sha256: file.sha256,
        storageKey: file.attachment.storageKey, kind: 'ticket', holderId }, select: { bytes: true } })
      if (!retained || BigInt(retained.bytes.length) !== file.attachment.sizeBytes
        || cashOriginalSha256(retained.bytes) !== file.sha256) throw new FinanceCashError('not_found')
      add({ source, id, attachmentId, filename: file.attachment.filename, mime: file.attachment.mime,
        bytes: Buffer.from(retained.bytes) })
    }
    checks.push(async () => { await check() })
  }
  const includes = (source: Source) => model.parts.some(p => p.source === source)
  const admitted = new Set<string>()
  for (const source of ['invoices', 'credits'] as const) {
    if (!includes(source)) continue
    const visible = []
    for (const row of data.rows[source]) {
      try {
        const deps = { prisma: db, clients: clients(),
          smtp: { prepareSmtpReceiptEvidence, readSmtpReceiptEvidence, fenceSmtpReceiptEvidence } }
        const input = await loadArtifactInput(deps, actor, { ledgerId: String(row.ledgerId), documentId: row.id,
          kind: source === 'invoices' ? 'invoice' : 'credit', format: 'pdf', locale: 'en-GB' })
        const check = async () => { await recheckArtifactSources(deps, actor, input) }
        await check()
        checks.push(check)
        const rules = input.render.legalSource.legalEvidence.rules
        const facts = rules.kind === 'invoice' ? rules.input.facts : rules.input.original.facts
        Object.assign(row, { regime: facts.regime, supplyKind: facts.supplyKind, taxTreatment: facts.taxTreatment,
          territory: facts.territory, placeOfSupplyCountry: facts.placeOfSupplyCountryCode,
          recipientTaxIdentifier: facts.recipientTaxIdentifier, vatStatus: facts.vatStatus,
          supplyDate: facts.supplyDate, originalTaxPointDate: facts.taxPointDate })
        if (rules.kind === 'invoice') Object.assign(row, { taxPointDate: facts.taxPointDate,
          vatPeriodEnd: facts.vatPeriodEnd, accountingPeriodEnd: facts.accountingPeriodEnd,
          localTaxFx: facts.localTaxFx, localVat: rules.result.evidence.localVat })
        else Object.assign(row, { correctionDate: rules.result.correctionDate,
          originalDocument: rules.input.originalDocument, recognition: rules.result.recognition,
          vatPeriodEnd: rules.input.vatPeriodEnd, accountingPeriodEnd: rules.input.accountingPeriodEnd,
          refundOrOffsetDate: rules.result.refundOrOffsetDate,
          taxRecognitionPeriodPending: rules.result.taxRecognitionPeriodPending })
        visible.push(row)
        admitted.add(row.id)
        for (const pin of input.files)
          data.documentFiles.push({ source, id: row.id, attachmentId: pin.attachmentId, pin })
      } catch {
        data.gaps.push({ source, id: row.id, reason: 'document_sources_unavailable' })
      }
    }
    data.rows[source] = visible
  }
  for (const f of data.documentFiles) {
    if (!model.originals || !includes(f.source)) continue
    try {
      if (f.pin.source.kind !== 'ticket') throw new FinanceCashError('not_found')
      await ticket(f.source, f.id, f.attachmentId, f.pin.source.id, undefined, f.pin)
    } catch (error) {
      if (error instanceof FinanceCashError && error.code === 'invalid') throw error
      data.gaps.push({ source: f.source, id: f.id, reason: 'original_unavailable' })
    }
  }
  for (const { source, id, fact } of data.documentFacts) {
    if (!admitted.has(id) || fact.statement.kind !== 'availability') continue
    const ref = fact.source
    try {
      if (ref.source.kind === 'smtp_receipt') {
        const statement = fact.statement
        const receipt = await prepareSmtpReceiptEvidence(db, actor, ref, statement)
        if (model.originals) add({ source, id, attachmentId: ref.attachmentId, filename: 'smtp-receipt.json',
          mime: 'application/json', bytes: receipt.bytes })
        checks.push(() => readSmtpReceiptEvidence(db, actor, ref, statement))
      } else if (ref.source.kind === 'ticket') await ticket(source, id, ref.attachmentId, ref.source.id, ref.sha256)
      else throw new FinanceCashError('not_found')
      const row = data.rows[source].find(r => r.id === id)!
      const evidence = (row.deliveryEvidence ?? []) as unknown[]
      evidence.push({ recordId: fact.id, revision: fact.revision, sourceSha256: ref.sha256,
        method: fact.statement.method, outcome: fact.statement.outcome, occurredAt: fact.statement.occurredAt })
      row.deliveryEvidence = evidence
    } catch (error) {
      if (error instanceof FinanceCashError && error.code === 'invalid') throw error
      data.gaps.push({ source, id, reason: 'delivery_evidence_unavailable' })
    }
  }
  return { originals: [...files.values()], recheck: async () => { for (const check of checks) await check() } }
}
