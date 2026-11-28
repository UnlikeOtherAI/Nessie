import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'

export type MailAttempt = {
  id: string; ledgerId: string; documentId: string; artifactId: string; pdfSha256: string
  debtorHash: string; mailFingerprint: string; senderId: string; sender: string
  recipient: string; subject: string; body: string
  senderUserId: string
}
export type MailAcceptance = { actionId: string; messageId: string; observedAt: Date; reply: Uint8Array }
export type MailAttemptState = MailAttempt & {
  actionState: 'ready' | 'dispatching' | 'sent' | 'delivery_unknown' | null
  observedAt: Date | null; beganDispatch: boolean; claimedAt: Date | null; evidenceRecorded: boolean
}
export type MailReceiptFile = MailAttempt & MailAcceptance & {
  attachmentId: string | null; sha256: string | null; storageKey: string | null; evidenceRecorded: boolean
}
type Scope = { organizationId: string; teamId: string }
type Db = PrismaClient | Prisma.TransactionClient

export async function loadMailAttempt(db: Db, scope: Scope, ledgerId: string, documentId: string) {
  const [row] = await db.$queryRaw<MailAttemptState[]>`SELECT b.id, b.ledger_id AS "ledgerId",
    b.document_id AS "documentId", b.artifact_id AS "artifactId", b.pdf_sha256 AS "pdfSha256",
    b.debtor_hash AS "debtorHash", b.mail_fingerprint AS "mailFingerprint", b.sender_id AS "senderId", b.sender, b.recipient, b.subject, b.body,
    b.sender_user_id AS "senderUserId", a.state AS "actionState", r.observed_at AS "observedAt",
    q.attempt_id IS NOT NULL AS "beganDispatch", a.claimed_at AS "claimedAt",
    EXISTS (SELECT 1 FROM finance_native_legal_records s WHERE s.ledger_id=b.ledger_id
      AND s.attempt_id=b.id AND s.source->'source'->>'kind'='smtp_receipt') AS "evidenceRecorded"
    FROM finance_native_mail_attempts b JOIN finance_native_ledgers l ON l.id=b.ledger_id
    LEFT JOIN mailbox_send_actions a ON a.connection_id=b.sender_id AND a.client_request_id=b.id
      AND a.owner_user_id=b.sender_user_id AND a.organization_id=l.organization_id
    LEFT JOIN finance_native_mail_dispatches q ON q.attempt_id=b.id
    LEFT JOIN finance_native_mail_receipts r ON r.attempt_id=b.id
    WHERE b.ledger_id=${ledgerId}::uuid AND b.document_id=${documentId}::uuid
      AND l.organization_id=${scope.organizationId}::uuid AND l.team_id=${scope.teamId}::uuid`
  return row ?? null
}

export async function insertMailAttempt(tx: Prisma.TransactionClient, input: Omit<MailAttempt, 'id'>, id: string = randomUUID()) {
  await tx.$executeRaw`INSERT INTO finance_native_mail_attempts (id,ledger_id,document_id,artifact_id,
    pdf_sha256,debtor_hash,mail_fingerprint,sender_id,sender,recipient,subject,body,sender_user_id)
    VALUES (${id}::uuid,${input.ledgerId}::uuid,${input.documentId}::uuid,${input.artifactId}::uuid,
      ${input.pdfSha256},${input.debtorHash},${input.mailFingerprint},${input.senderId}::uuid,${input.sender},${input.recipient},
      ${input.subject},${input.body},${input.senderUserId}::uuid)`
  return { id, ...input }
}

export async function markMailDispatchAdmitted(tx: Prisma.TransactionClient, attempt: MailAttempt, fence: Date) {
  const [claim] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM mailbox_send_actions
    WHERE connection_id=${attempt.senderId}::uuid AND client_request_id=${attempt.id}::uuid
      AND owner_user_id=${attempt.senderUserId}::uuid AND content_fingerprint=${attempt.mailFingerprint}
      AND state='dispatching' AND claimed_at>=${fence}
    FOR SHARE`
  if (!claim) return false
  await tx.$executeRaw`INSERT INTO finance_native_mail_dispatches (attempt_id) VALUES (${attempt.id}::uuid)
    ON CONFLICT (attempt_id) DO NOTHING`
  return true
}

export async function retainMailAcceptance(tx: Prisma.TransactionClient, attemptId: string,
  observation: MailAcceptance) {
  await tx.$executeRaw`INSERT INTO finance_native_mail_receipts (attempt_id,send_action_id,message_id,observed_at,smtp_reply)
    VALUES (${attemptId}::uuid,${observation.actionId}::uuid,${observation.messageId},
      ${observation.observedAt},${observation.reply})`
}

export async function loadMailReceipt(db: Db, scope: Scope, attemptId: string) {
  const [receipt] = await db.$queryRaw<MailReceiptFile[]>`SELECT b.id, b.ledger_id AS "ledgerId",
    b.document_id AS "documentId", b.artifact_id AS "artifactId", b.pdf_sha256 AS "pdfSha256",
    b.debtor_hash AS "debtorHash", b.mail_fingerprint AS "mailFingerprint", b.sender_id AS "senderId", b.sender, b.recipient, b.subject, b.body,
    b.sender_user_id AS "senderUserId", r.send_action_id AS "actionId", r.message_id AS "messageId",
    r.observed_at AS "observedAt", r.smtp_reply AS "reply", f.attachment_id AS "attachmentId", f.sha256, f.storage_key AS "storageKey",
    EXISTS (SELECT 1 FROM finance_native_legal_records s WHERE s.ledger_id=b.ledger_id
      AND s.attempt_id=b.id AND s.source->'source'->>'kind'='smtp_receipt') AS "evidenceRecorded"
    FROM finance_native_mail_attempts b JOIN finance_native_ledgers l ON l.id=b.ledger_id
    JOIN finance_native_mail_receipts r ON r.attempt_id=b.id
    LEFT JOIN finance_native_mail_receipt_files f ON f.attempt_id=b.id
    WHERE b.id=${attemptId}::uuid AND l.organization_id=${scope.organizationId}::uuid
      AND l.team_id=${scope.teamId}::uuid`
  return receipt ?? null
}
