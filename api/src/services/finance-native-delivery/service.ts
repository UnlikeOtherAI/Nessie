import type { Prisma, PrismaClient } from '@prisma/client'
import { normalizeOutboundAddress } from '@nessie/agent-mail'
import { ConnectedMailError, dispatchMailboxSendAction, listConnectedMailAccounts, mailboxForActor,
  mailboxSendFingerprint, MAILBOX_SEND_STALE_CLAIM_WINDOW_MS, type ConnectedMailDeps } from '@nessie/team-admin'
import { FinanceDraftContentSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { FINANCE_NATIVE_RENDER_VERSION } from '@nessie/schemas/finance-invoice-appearance'
import { FINANCE_NATIVE_RULES_V2_VERSION, getFinanceInvoicingJurisdiction } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { FinanceNativeIssuerCommercialProfileSchema, FinanceNativeRuleSnapshotSchema } from '@nessie/schemas/finance-native-operations'
import { isStandalonePdfIssuePermitted } from '../finance-native-rules/eu-uk-helpers.js'
import type { FinanceNativeLegalRecordCommand } from '@nessie/schemas/finance-native-legal'
import type { FinanceMailSelection, FinanceMailSend, FinanceMailStatus } from '@nessie/schemas/finance-native-legal'
import type { FinanceMailProposalReceipt } from '@nessie/schemas/finance-native-legal'
import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { z } from 'zod'
import { FinanceMailSelectionSchema, FinanceMailStatusSchema } from '@nessie/schemas/finance-native-legal'
import type { FileService } from '@nessie/runtime'
import type { createFinanceClientService } from '../finance-clients/service.js'
import { prepareFinanceNativeAccess, type PreparedFinanceNativeAccess } from '../finance-native-access.js'
import type { FinanceNativeArtifactService } from '../finance-native-artifacts/index.js'
import { artifactSha256, financeNativeArtifactFilename } from '../finance-native-artifacts/bytes.js'
import { financeNativeHash } from '../finance-native-core/index.js'
import { lockFinanceNativeLedger } from '../finance-native-core/transaction.js'
import { refuseLegal } from '../finance-native-legal/errors.js'
import { prepareLegalCommandFromMailbox } from './evidence.js'
import { isPairedFinanceHuman } from '../finance-paired-access.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'
import { listGrantedMailboxes } from '../mcp-agent/mailbox-grants.js'
import { insertMailAttempt, loadMailAttempt, loadMailReceipt, retainMailAcceptance, markMailDispatchAdmitted,
  type MailAttempt, type MailAttemptState } from './store.js'

type Db = PrismaClient | Prisma.TransactionClient
type MailApproval = { attemptId: string; commit: FinanceProposalCommit<FinanceMailProposalReceipt> }
type Dependencies = {
  prisma: PrismaClient
  files: FileService
  clients: Pick<ReturnType<typeof createFinanceClientService>, 'resolve'>
  artifacts: Pick<FinanceNativeArtifactService, 'open' | 'openPairedPdf'>
  mail: Pick<ConnectedMailDeps, 'encryptionSecret' | 'sendMailbox'>
  record: (actor: AuthorizedActionContext, command: FinanceNativeLegalRecordCommand) => Promise<unknown>
}
const currentScope = (actor: AuthorizedActionContext) =>
  ({ organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!, userId: actor.actor.actorId,
    uoaTeamRoles: actor.actionContext.uoaTeamRoles })
const teamMailboxFilter = (scope: ReturnType<typeof currentScope>) => ({
  organizationId: scope.organizationId, teamId: scope.teamId,
  ownerUserId: null, clientsOnly: false, commsEndpoint: null, status: 'active' as const,
  credential: { isNot: null },
})
const acceptsRetry = (attempt: MailAttemptState) =>
  attempt.actionState === 'ready' || attempt.actionState === null && !attempt.beganDispatch
const isSending = (attempt: MailAttemptState) => attempt.actionState === 'dispatching' && attempt.claimedAt
  && Date.now() - attempt.claimedAt.getTime() <= MAILBOX_SEND_STALE_CLAIM_WINDOW_MS
type AttemptDisplay = Omit<NonNullable<FinanceMailStatus['attempt']>, 'canRetry' | 'senderId'>
const displayAttempt = (attempt: MailAttemptState): AttemptDisplay => ({
  from: attempt.sender, to: attempt.recipient, subject: attempt.subject, body: attempt.body,
  observedAt: attempt.observedAt?.toISOString() ?? null,
  state: attempt.evidenceRecorded ? 'recorded' : attempt.observedAt ? 'accepted'
    : isSending(attempt) ? 'sending' : acceptsRetry(attempt) ? 'ready' : 'unknown',
})
const FinanceMailAttemptReadSchema = FinanceMailSelectionSchema.extend({
  attemptId: FinanceMailSelectionSchema.shape.documentId,
  attachment: z.object({ filename: FinanceMailStatusSchema.shape.filename, sha256: z.string().regex(/^[0-9a-f]{64}$/),
    format: z.literal('pdf'), documentVersion: z.literal(1) }).strict(),
  attempt: FinanceMailStatusSchema.shape.attempt.unwrap().omit({ canRetry: true, senderId: true }),
}).strict()
const reservedMailProposal = (tx: Db, scope: ReturnType<typeof currentScope>, attemptId: string) =>
  tx.approvalRequest.findFirst({ where: { organizationId: scope.organizationId, teamId: scope.teamId,
    toolCallId: attemptId,
    action: { in: [APPROVAL_ACTIONS.financeNativeSendInvoice, APPROVAL_ACTIONS.financeNativeSendCredit] },
    OR: [{ status: 'approved' }, { status: 'pending', expiresAt: { gt: new Date() } }] }, select: { id: true } })
const resource = (query: FinanceMailSelection) => query.documentKind === 'invoice' ? 'finance_invoice' : 'finance_credit'
const accessFor = (db: PrismaClient, actor: AuthorizedActionContext, query: FinanceMailSelection) =>
  prepareFinanceNativeAccess(db, actor, { resourceType: resource(query), action: 'create' })
const target = (query: FinanceMailSelection, evidenceHash: string) =>
  ({ kind: 'document' as const, documentKind: query.documentKind, documentId: query.documentId, version: 1 as const, evidenceHash })

async function loadPreparation(db: Db, access: PreparedFinanceNativeAccess, query: FinanceMailSelection) {
  const row = await db.financeNativeDocument.findFirst({ where: { id: query.documentId, ledgerId: query.ledgerId,
    kind: query.documentKind, legalPreparation: { isNot: null },
    operation: { ledger: { organizationId: access.organizationId, teamId: access.teamId } },
  }, select: { number: true, issueDate: true, evidenceHash: true, economicDebtor: true, content: true,
    issuerId: true, issuerVersion: true,
    legalEvidence: { select: { rules: true } },
    legalFinalization: { select: { documentId: true } } } })
  if (!row) return refuseLegal('not_found')
  return row
}

async function isPreparedDocumentStandalonePdfBlocked(
  db: Db,
  ledgerId: string,
  row: Awaited<ReturnType<typeof loadPreparation>>,
): Promise<boolean> {
  if (!row.legalEvidence?.rules) return false
  const parsedRules = FinanceNativeRuleSnapshotSchema.safeParse(row.legalEvidence.rules)
  if (!parsedRules.success) return false
  const snap = parsedRules.data
  const evidence = snap.result.evidence
  if (evidence.rulesVersion !== FINANCE_NATIVE_RULES_V2_VERSION) return false
  const spec = getFinanceInvoicingJurisdiction(evidence.country)
  if (!spec) return false
  const facts = snap.kind === 'invoice' ? snap.input.facts : snap.input.original.facts
  const issuerVer = await db.financeNativeIssuerVersion.findFirst({
    where: { ledgerId, issuerId: row.issuerId, version: row.issuerVersion },
    select: { commercialProfile: true },
  })
  const parsedProfile = issuerVer?.commercialProfile
    ? FinanceNativeIssuerCommercialProfileSchema.safeParse(issuerVer.commercialProfile)
    : null
  const effectiveProfile = parsedProfile?.success ? parsedProfile.data : null
  const isDomestic = facts.debtorEstablishedCountryCode === evidence.country
    && facts.placeOfSupplyCountryCode === evidence.country
  return !isStandalonePdfIssuePermitted(spec, {
    isDomestic,
    isVatRegistered: facts.vatStatus === 'registered' || facts.vatStatus === 'identified_person',
    isVatGroup: facts.regime === 'vat_group' || effectiveProfile?.regime === 'vat_group',
    issueDate: row.issueDate.toISOString().slice(0, 10),
    enterpriseSizeTier: effectiveProfile?.enterpriseSizeTier ?? facts.enterpriseSizeTier,
  })
}

const isCurrentIssueDay = (issueDate: Date) =>
  issueDate.toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10)

async function hasOtherDelivery(db: Db, query: FinanceMailSelection, evidenceHash: string) {
  const records = await db.financeNativeLegalRecord.findMany({ where: { ledgerId: query.ledgerId,
    documentId: query.documentId, targetHash: financeNativeHash(target(query, evidenceHash)), recordKind: 'availability',
  }, select: { attemptId: true, attemptRevision: true, statement: true },
  orderBy: { attemptRevision: 'desc' }, take: 1001 })
  if (records.length > 1000) return refuseLegal('history_incomplete')
  const seen = new Set<string>()
  for (const row of records) {
    if (!row.attemptId || seen.has(row.attemptId)) continue
    seen.add(row.attemptId)
    const s = row.statement
    if (s && typeof s === 'object' && !Array.isArray(s)
      && (s.outcome === 'transmitted' || s.outcome === 'recipient_available'
        || s.outcome === 'unknown' && ['existing_transmission', 'recipient_availability'].includes(String(s.method)))) return true
  }
  return false
}

export function createFinanceNativeMailDelivery(deps: Dependencies) {
  const db = deps.prisma
  const resolveRecipient = async (actor: AuthorizedActionContext, content: unknown) => {
    const delivery = FinanceDraftContentSchema.parse(content).deliveryContact
    const email = delivery?.email
    const recipient = normalizeOutboundAddress(email?.value)
    if (!delivery || !email || !recipient) return { recipient: null, changed: false }
    const { client } = await deps.clients.resolve(actor, delivery.reference)
    if (client.role !== 'person') return refuseLegal('source_unavailable')
    if (email.source.kind !== 'crm') return { recipient, changed: false }
    const fieldKey = email.source.fieldKey
    const live = client.contactFields.find(field => field.key === fieldKey && field.type === 'email')?.value
    if (live === undefined || live === null) return refuseLegal('source_unavailable')
    const values = Array.isArray(live) ? live : [live]
    const current = values.some(value => typeof value === 'string' && normalizeOutboundAddress(value) === recipient)
    return { recipient: current ? recipient : null, changed: !current }
  }
  const listSenders = async (actor: AuthorizedActionContext) => {
    const scope = currentScope(actor)
    const rows = await listConnectedMailAccounts(db, scope)
    const selected = rows.filter(row => row.source === 'mailbox' && row.scope === 'shared' && row.canSend)
    const eligible = new Set((await db.mailboxConnection.findMany({ where: {
      ...teamMailboxFilter(scope), id: { in: selected.map(row => row.id) },
    }, select: { id: true } })).map(row => row.id))
    return selected.filter(row => eligible.has(row.id)).slice(0, 100)
      .map(({ id, address }) => ({ id, address }))
  }

  const read = async (actor: AuthorizedActionContext, query: FinanceMailSelection,
    pairedReview = false): Promise<FinanceMailStatus> => {
    const access = pairedReview && isPairedFinanceHuman(actor)
      ? await prepareFinanceNativeAccess(db, actor, { resourceType: resource(query), action: 'view' })
      : await accessFor(db, actor, query)
    const view = await prepareFinanceNativeAccess(db, actor, { resourceType: resource(query), action: 'view' })
    await view.recheckDelivery(db)
    const current = await access.consume(db), scope = currentScope(current)
    const document = await loadPreparation(db, access, query)
    const artifact = await db.financeNativeArtifact.findFirst({ where: { id: query.artifactId,
      ledgerId: query.ledgerId, documentId: query.documentId, documentVersion: 1,
      renderVersion: FINANCE_NATIVE_RENDER_VERSION,
      outputs: { some: { format: 'pdf' } },
    }, select: { id: true } })
    if (!artifact) return refuseLegal('artifact_unavailable')
    const attempt = await loadMailAttempt(db, scope, query.ledgerId, query.documentId)
    const held = attempt && await reservedMailProposal(db, scope, attempt.id)
    const { recipient, changed } = await resolveRecipient(current, document.content)
    const existing: FinanceMailStatus['attempt'] = attempt?.artifactId === query.artifactId ? {
      ...displayAttempt(attempt),
      senderId: attempt.senderId,
      canRetry: !held && acceptsRetry(attempt) && attempt.senderUserId === scope.userId,
    } : null
    const block = attempt && !existing ? 'other_pdf'
      : document.legalFinalization || !isCurrentIssueDay(document.issueDate)
        || await isPreparedDocumentStandalonePdfBlocked(db, query.ledgerId, document) ? 'issue_date'
      : changed ? 'recipient_changed'
        : !recipient ? 'recipient_missing'
        : await hasOtherDelivery(db, query, document.evidenceHash) ? 'existing_delivery' : null
    const senders = !block && (!existing || existing.canRetry)
      ? (await listSenders(current)).filter(sender => sender.address !== recipient) : []
    if (existing?.canRetry) existing.canRetry = senders.some(sender =>
      sender.id === existing.senderId && sender.address === existing.from)
    await access.recheckDelivery(db)
    await view.recheckDelivery(db)
    return { ledgerId: query.ledgerId, documentId: query.documentId, artifactId: query.artifactId,
      recipient, number: document.number, filename: financeNativeArtifactFilename(document.number, 'pdf').filename,
      blocked: block, senders, attempt: existing }
  }

  /** Read the bounded Finance copy only. Mailbox consent governs disclosure, with no provider fetch. */
  const readPairedAttempt = async (actor: AuthorizedActionContext, query: FinanceMailSelection) => {
    const resourceType = resource(query)
    const view = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'view' })
    const access = await prepareFinanceNativeAccess(db, actor, { resourceType, action: 'create' }, undefined,
      { inspectDocumentDelivery: true })
    const current = await access.consume(db), scope = currentScope(current)
    const document = await loadPreparation(db, access, query)
    const attempt = await loadMailAttempt(db, scope, query.ledgerId, query.documentId)
    if (!attempt || attempt.artifactId !== query.artifactId) return refuseLegal('not_found')
    const { recipient } = await resolveRecipient(current, document.content)
    if (!recipient || recipient !== attempt.recipient
      || financeNativeHash(document.economicDebtor) !== attempt.debtorHash)
      return refuseLegal('source_unavailable')
    const pdf = await deps.artifacts.openPairedPdf(current, { ledgerId: query.ledgerId, documentId: query.documentId,
      artifactId: query.artifactId, kind: query.documentKind })
    pdf.stream.destroy()
    if (pdf.receipt.sha256 !== attempt.pdfSha256 || pdf.receipt.documentVersion !== 1)
      return refuseLegal('artifact_unavailable')
    await access.recheckDelivery(db)
    await view.recheckDelivery(db)
    const grants = await listGrantedMailboxes(db, current)
    if (!grants.some(grant => grant.source === 'mailbox' && grant.scope === 'shared'
      && grant.accountId === attempt.senderId && grant.address === attempt.sender))
      return refuseLegal('source_unavailable')
    const output = FinanceMailAttemptReadSchema.safeParse({ ...query, attemptId: attempt.id,
      attachment: { filename: financeNativeArtifactFilename(document.number, 'pdf').filename,
        sha256: pdf.receipt.sha256, format: 'pdf', documentVersion: pdf.receipt.documentVersion },
      attempt: displayAttempt(attempt) })
    return output.success ? output.data : refuseLegal('evidence_mismatch')
  }

  const record = async (actor: AuthorizedActionContext, query: FinanceMailSelection): Promise<void> => {
    const access = await accessFor(db, actor, query)
    const current = await access.consume(db), scope = currentScope(current)
    const document = await loadPreparation(db, access, query)
    const attempt = await loadMailAttempt(db, scope, query.ledgerId, query.documentId)
    if (!attempt?.observedAt || attempt.artifactId !== query.artifactId || attempt.evidenceRecorded) return
    const receipt = await loadMailReceipt(db, scope, attempt.id)
    if (!receipt) return
    const command = await prepareLegalCommandFromMailbox(db, deps.files, current, receipt,
      target(query, document.evidenceHash))
    await deps.record(current, command)
  }

  const send = async (actor: AuthorizedActionContext, query: FinanceMailSelection, input: FinanceMailSend,
    approval?: MailApproval) => {
    const access = await accessFor(db, actor, query)
    const current = await access.consume(db), scope = currentScope(current)
    const document = await loadPreparation(db, access, query)
    // No destination derived from a display association or supplied by a new CRM search.
    const { recipient } = await resolveRecipient(current, document.content)
    if (!recipient || input.recipient !== recipient || input.subject !== document.number)
      return refuseLegal('evidence_mismatch')
    const previous = await loadMailAttempt(db, scope, query.ledgerId, query.documentId)
    if (previous && approval && previous.id !== approval.attemptId) return refuseLegal('evidence_mismatch')
    if (previous && (previous.observedAt || !acceptsRetry(previous))) return
    const connection = await mailboxForActor(db, scope, input.senderId)
    if (connection.address !== input.sender || connection.address === recipient
      || !await db.mailboxConnection.findFirst({ where: { ...teamMailboxFilter(scope), id: connection.id },
        select: { id: true } }))
      return refuseLegal('source_unavailable')

    const pdf = await deps.artifacts.open(current, { ledgerId: query.ledgerId, documentId: query.documentId,
      artifactId: query.artifactId, kind: query.documentKind, format: 'pdf' })
    const chunks: Buffer[] = []
    try {
      if (pdf.receipt.sha256 !== input.pdfSha256 || pdf.receipt.documentVersion !== 1
        || pdf.receipt.renderVersion !== FINANCE_NATIVE_RENDER_VERSION)
        return refuseLegal('artifact_unavailable')
      for await (const chunk of pdf.stream) chunks.push(Buffer.from(chunk))
    } finally { pdf.stream.destroy() }
    const bytes = Buffer.concat(chunks)
    if (bytes.length !== pdf.receipt.byteLength || artifactSha256(bytes) !== input.pdfSha256)
      return refuseLegal('artifact_unavailable')

    const attachments = [{ filename: financeNativeArtifactFilename(document.number, 'pdf').filename,
      contentType: 'application/pdf', content: bytes }]
    const mail = { to: [recipient], subject: document.number, body: input.body }
    const reviewed = { ...query, pdfSha256: input.pdfSha256, debtorHash: financeNativeHash(document.economicDebtor),
      mailFingerprint: mailboxSendFingerprint(mail, attachments),
      senderId: connection.id, sender: connection.address, recipient, subject: document.number, body: input.body,
      senderUserId: scope.userId }
    const blockSend = async (tx: Prisma.TransactionClient) => {
      const latest = await loadPreparation(tx, access, query)
      if (latest.legalFinalization || !isCurrentIssueDay(latest.issueDate)
        || await isPreparedDocumentStandalonePdfBlocked(tx, query.ledgerId, latest)
        || await hasOtherDelivery(tx, query, latest.evidenceHash)) return refuseLegal('not_finalizable')
    }
    const guardOriginalAttempt = async (tx: Prisma.TransactionClient, attempt: MailAttempt) => {
      if (approval) {
        if (attempt.id !== approval.attemptId) return refuseLegal('evidence_mismatch')
        await approval.commit.check(tx, false)
        return
      }
      if (await reservedMailProposal(tx, scope, attempt.id)) return refuseLegal('evidence_mismatch')
    }
    const attempt = await db.$transaction(async tx => {
      await lockFinanceNativeLedger(tx, query.ledgerId)
      await access.lockForCommit(tx)
      await access.consume(tx)
      await blockSend(tx)
      const prior = await loadMailAttempt(tx, scope, query.ledgerId, query.documentId)
      if (prior && !sameReviewedSend(prior, reviewed)) return refuseLegal('evidence_mismatch')
      if (prior) { await guardOriginalAttempt(tx, prior); return prior }
      if (approval) await approval.commit.check(tx, false)
      return insertMailAttempt(tx, reviewed, approval?.attemptId)
    }, approval ? { timeout: 30_000 } : undefined)

    try {
      await dispatchMailboxSendAction(db, { connection, organizationId: scope.organizationId,
        ownerUserId: scope.userId, clientRequestId: attempt.id,
        mail: { ...mail, idempotencyKey: attempt.id }, attachments,
        retainAcceptance: async (tx, acceptance) => {
          await retainMailAcceptance(tx, attempt.id, acceptance)
          await approval?.commit.complete(tx, { attemptId: attempt.id, documentId: attempt.documentId,
            artifactId: attempt.artifactId, actionId: acceptance.actionId, pdfSha256: attempt.pdfSha256,
            observedAt: acceptance.observedAt.toISOString(), outcome: 'smtp_accepted' })
        },
      }, { ...deps.mail, authorizeDispatch: async run => {
        if ((await resolveRecipient(await access.consume(db), document.content)).recipient !== recipient)
          return refuseLegal('source_unavailable')
        // Take the existing finance authority and mailbox identity fences just
        // before the provider call. They define the send admission instant.
        await db.$transaction(async tx => {
          await lockFinanceNativeLedger(tx, query.ledgerId)
          await access.lockForCommit(tx)
          await access.consume(tx)
          await blockSend(tx)
          await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id=${connection.id}::uuid FOR SHARE`
          const live = await tx.mailboxConnection.findFirst({ where: {
            ...teamMailboxFilter(scope), id: connection.id, address: attempt.sender,
            ownershipRevision: connection.ownershipRevision, username: connection.username,
            smtpSecurity: connection.smtpSecurity, smtpHost: connection.smtpHost, smtpPort: connection.smtpPort,
          }, select: { id: true } })
          const staleAt = new Date(Date.now() - MAILBOX_SEND_STALE_CLAIM_WINDOW_MS)
          if (!live) return refuseLegal('source_unavailable')
          await guardOriginalAttempt(tx, attempt)
          if (!await markMailDispatchAdmitted(tx, attempt, staleAt)) return refuseLegal('source_unavailable')
          await approval?.commit.dispatch?.(tx)
        }, approval ? { timeout: 30_000 } : undefined)
        return run()
      } })
    } catch (error) {
      if (approval?.commit.unknown) await db.$transaction(approval.commit.unknown)
      if (!(error instanceof ConnectedMailError) || ![
        'DELIVERY_UNKNOWN', 'NEEDS_REAUTHORIZATION', 'PROVIDER_FAILED', 'DELIVERY_REJECTED',
      ].includes(error.code)) throw error
      return
    }
    // Receipt storage and legal writing can recover independently of SMTP.
    // The client observes acceptance even if it must retry recording.
    try { await record(actor, query) }
    catch { await access.recheckDelivery(db) }
  }
  return {
    read: (actor: AuthorizedActionContext, query: FinanceMailSelection) => read(actor, query),
    readPairedAttempt,
    reviewProposal: async (actor: AuthorizedActionContext, query: FinanceMailSelection) => {
      const { attempt, ...current } = await read(actor, query, true)
      return { ...current, attempt: attempt && { state: attempt.state, observedAt: attempt.observedAt } }
    },
    send, record,
  }
}

export type FinanceNativeMailDelivery = ReturnType<typeof createFinanceNativeMailDelivery>

function sameReviewedSend(saved: MailAttempt, current: Omit<MailAttempt, 'id'>) {
  return saved.artifactId === current.artifactId && saved.pdfSha256 === current.pdfSha256
    && saved.senderId === current.senderId && saved.sender === current.sender
    && saved.recipient === current.recipient && saved.subject === current.subject && saved.body === current.body
    && saved.senderUserId === current.senderUserId && saved.debtorHash === current.debtorHash
    && saved.mailFingerprint === current.mailFingerprint
}
