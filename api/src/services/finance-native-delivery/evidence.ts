import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FileService } from '@nessie/runtime'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { FinanceNativeLegalStatementSchema, type FinanceNativeLegalRecordCommand, type FinanceNativeLegalSource,
  type FinanceNativeLegalStatement } from '@nessie/schemas/finance-native-legal'
import { financeNativeHash, type FinanceNativeTransaction } from '../finance-native-core/index.js'
import { refuseLegal } from '../finance-native-legal/errors.js'
import { loadMailReceipt, type MailReceiptFile } from './store.js'

const sourceKind = 'smtp_receipt' as const
export const smtpReceiptBytes = (r: MailReceiptFile) => Buffer.from(JSON.stringify({
  version: 1, protocol: 'SMTP', attemptId: r.id, messageId: r.messageId, observedAt: r.observedAt.toISOString(),
  from: r.sender, recipient: r.recipient, pdfSha256: r.pdfSha256, dataReplyBase64: Buffer.from(r.reply).toString('base64'),
}))
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const statementFor = (r: MailReceiptFile, target: Extract<FinanceNativeLegalStatement, { kind: 'availability' }>['target']) =>
  FinanceNativeLegalStatementSchema.parse({
    kind: 'availability', target, artifact: { id: r.artifactId, version: 1, sha256: r.pdfSha256 },
    attemptId: r.id, recipient: { destination: r.recipient, economicDebtorHash: r.debtorHash },
    method: 'existing_transmission', outcome: 'transmitted', occurredAt: r.observedAt.toISOString(), plannedFor: null,
    observation: 'The connected SMTP server accepted the message after receiving its complete data. Message-ID: ' + r.messageId,
  })
async function requireReceipt(db: Prisma.TransactionClient, actor: AuthorizedActionContext,
  source: FinanceNativeLegalSource,
  statement: FinanceNativeLegalStatement, ledgerId?: string) {
  const { organizationId, teamId } = actor.tenant
  if (!teamId || actor.actor.actorType !== 'user' || actor.actionContext.agentId || source.source.kind !== sourceKind
    || statement.kind !== 'availability' || statement.target.kind !== 'document'
    || (await consumeActorHumanAuthority(db, actor)).status !== 'allowed')
    return refuseLegal('source_unavailable')
  // Finance history belongs to the selected team. Revoking a mailbox connection
  // severs sending access, while the immutable receipt retains no inbox access.
  const r = await loadMailReceipt(db, { organizationId, teamId }, source.source.id)
  if (!r || ledgerId && r.ledgerId !== ledgerId || r.documentId !== statement.target.documentId
    || r.attachmentId !== source.attachmentId || r.sha256 !== source.sha256
    || financeNativeHash(statementFor(r, statement.target)) !== financeNativeHash(statement))
    return refuseLegal('evidence_mismatch')
  const bytes = smtpReceiptBytes(r)
  const attachment = await db.attachment.findFirst({ where: {
    id: source.attachmentId, organizationId, removedAt: null, mime: 'application/json', sizeBytes: BigInt(bytes.length),
  } })
  if (!attachment || attachment.storageKey !== r.storageKey || source.sha256 !== digest(bytes)) return refuseLegal('source_unavailable')
  return { bytes, attachment }
}

export async function prepareSmtpReceiptEvidence(db: PrismaClient, actor: AuthorizedActionContext,
  source: FinanceNativeLegalSource, statement: FinanceNativeLegalStatement) {
  const { bytes } = await requireReceipt(db, actor, source, statement)
  return { statement, bytes, consume: async (tx: Prisma.TransactionClient, current: AuthorizedActionContext) => {
    await tx.$queryRaw`SELECT id FROM attachments WHERE id=${source.attachmentId}::uuid FOR SHARE`
    await requireReceipt(tx, current, source, statement)
  } }
}

export async function fenceSmtpReceiptEvidence(context: FinanceNativeTransaction, source: FinanceNativeLegalSource,
  statement: FinanceNativeLegalStatement): Promise<void> {
  await context.tx.$queryRaw`SELECT id FROM attachments WHERE id=${source.attachmentId}::uuid FOR SHARE`
  await requireReceipt(context.tx, context.actor, source, statement)
}

export async function readSmtpReceiptEvidence(db: Prisma.TransactionClient, actor: AuthorizedActionContext,
  source: FinanceNativeLegalSource, statement: FinanceNativeLegalStatement): Promise<void> {
  await requireReceipt(db, actor, source, statement)
}

export async function prepareLegalCommandFromMailbox(db: PrismaClient, files: FileService,
  actor: AuthorizedActionContext, receipt: MailReceiptFile,
  target: Extract<FinanceNativeLegalStatement, { kind: 'availability' }>['target']):
  Promise<FinanceNativeLegalRecordCommand> {
  const { organizationId, teamId } = actor.tenant
  if (!teamId || receipt.documentId !== target.documentId) return refuseLegal('source_unavailable')
  const scope = { organizationId, teamId }
  const bytes = smtpReceiptBytes(receipt), sha256 = digest(bytes)
  let attachmentId = receipt.attachmentId
  if (!attachmentId) {
    try {
      const stored = await files.store({ organizationId, uploaderId: null,
        attribution: { organizationId, teamId, userId: actor.actor.actorId, actorId: actor.actor.actorId,
          actorType: actor.actor.actorType, uoaIdentity: actor.actionContext.uoaIdentity },
        scope: { teamId }, filename: 'smtp-receipt.json', mime: 'application/json',
        body: Readable.from([bytes]), computeDigest: true,
        onStored: async (tx, file, written) => {
          if (written.contentDigest !== 'sha256:' + sha256 || file.sizeBytes !== BigInt(bytes.length)
            || (await consumeActorHumanAuthority(tx, actor)).status !== 'allowed') return refuseLegal('source_unavailable')
          await tx.$executeRaw`INSERT INTO finance_native_mail_receipt_files (attempt_id,attachment_id,sha256,storage_key,size_bytes)
            VALUES (${receipt.id}::uuid,${file.id}::uuid,${sha256},${file.storageKey},${file.sizeBytes})`
        } })
      attachmentId = stored.attachment.id
    } catch (error) {
      attachmentId = (await loadMailReceipt(db, scope, receipt.id))?.attachmentId ?? null
      if (!attachmentId) throw error
    }
  }
  const evidence = { attachmentId, source: { kind: sourceKind, id: receipt.id }, sha256 }
  const statement = statementFor(receipt, target)
  await requireReceipt(db, actor, evidence, statement)
  return { contractVersion: 1, key: receipt.id, ledgerId: receipt.ledgerId, statement, evidence,
    expectedAttemptRevision: 0 }
}
