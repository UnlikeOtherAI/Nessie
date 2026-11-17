import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient, MailboxSignatureSetting } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  DEFAULT_MAILBOX_SIGNATURE_SETTINGS,
  UpdateMailboxSignatureSettingsBodySchema,
  type AccountKind,
  type AuthorizedActionContext,
  type MailboxSignatureSettings,
  type UpdateMailboxSignatureSettingsBody,
} from '@nessie/schemas'
import { withMailConnectionSettingsAccess, type MailConnectionSettingsViewer } from './mail-connection-settings-access.js'

/**
 * Each mailbox's company-signature switch and its autonomous-reply identity,
 * for the three mailbox kinds: a connected mailbox (`mailbox`), a Gmail or
 * Microsoft account (`comms`) and a hosted agent mailbox (`agent`). An absent
 * row is the defaults.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type SignatureMailboxKind = 'mailbox' | 'comms' | 'agent'

export class MailboxSignatureSettingsError extends Error {
  constructor(readonly code: 'CONTACT_NOT_MEMBER') {
    super('The contact person must be an active member of this organisation.')
    this.name = 'MailboxSignatureSettingsError'
  }
}

export const readMailboxSignatureSettings = async (
  db: Db, input: { kind: SignatureMailboxKind; mailboxId: string },
  prepared?: MailboxSignatureSetting | null,
): Promise<MailboxSignatureSettings> => {
  const row = prepared === null ? null
    : prepared?.mailboxKind === input.kind && prepared.mailboxId === input.mailboxId ? prepared
    : await db.mailboxSignatureSetting.findUnique({
    where: { mailboxKind_mailboxId: { mailboxKind: input.kind, mailboxId: input.mailboxId } },
  })
  if (!row) return { ...DEFAULT_MAILBOX_SIGNATURE_SETTINGS }
  return {
    agentIdentity: row.agentIdentity === 'person' ? 'person' : 'agent',
    agentSubtitle: row.agentSubtitle,
    contactUserId: row.contactUserId,
    enabled: row.enabled,
  }
}

/** Merge a partial write into the stored settings. The caller has already decided the writer may manage the mailbox. */
export const writeMailboxSignatureSettings = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string | null; userId: string; kind: SignatureMailboxKind;
    mailboxId: string; write: UpdateMailboxSignatureSettingsBody },
): Promise<MailboxSignatureSettings> => {
  const write = UpdateMailboxSignatureSettingsBodySchema.parse(input.write)
  const next = { ...await readMailboxSignatureSettings(tx, { kind: input.kind, mailboxId: input.mailboxId }), ...write }
  if (next.agentSubtitle !== null) next.agentSubtitle = next.agentSubtitle.trim() || null
  if (write.contactUserId && !await tx.organizationMember.findFirst({ where: {
    organizationId: input.organizationId, userId: write.contactUserId, deactivatedAt: null,
  }, select: { userId: true } })) throw new MailboxSignatureSettingsError('CONTACT_NOT_MEMBER')
  await tx.mailboxSignatureSetting.upsert({
    where: { mailboxKind_mailboxId: { mailboxKind: input.kind, mailboxId: input.mailboxId } },
    create: { ...next, mailboxId: input.mailboxId, mailboxKind: input.kind, organizationId: input.organizationId,
      updatedById: input.userId },
    update: { ...next, updatedById: input.userId },
  })
  await writeAuditEntryInTransaction(tx, { organizationId: input.organizationId, teamId: input.teamId,
    actorType: 'user', actorId: input.userId, action: 'mail.signature.settings.updated',
    resourceType: input.kind === 'agent' ? 'agent_mailbox' : `${input.kind}_connection`,
    resourceId: input.mailboxId, outcome: 'success', requestId: randomUUID(),
    metadata: { enabled: next.enabled, agentIdentity: next.agentIdentity } })
  return next
}

/** GET/PUT /api/accounts/:accountId/signature — the same access rule as the account's mail-sync settings. */
export const mailConnectionSignatureSettings = async (
  prisma: PrismaClient, viewer: MailConnectionSettingsViewer, target: { id: string; kind: AccountKind },
  write?: UpdateMailboxSignatureSettingsBody, actor?: AuthorizedActionContext,
): Promise<MailboxSignatureSettings | 'forbidden' | null> =>
  withMailConnectionSettingsAccess(prisma, viewer, target, actor, async (tx, access) => {
    if (!write) return readMailboxSignatureSettings(tx, { kind: access.kind, mailboxId: access.id })
    if (!access.canManage) return 'forbidden' as const
    return writeMailboxSignatureSettings(tx, { organizationId: viewer.organizationId, teamId: viewer.teamId,
      userId: viewer.userId, kind: access.kind, mailboxId: access.id, write })
  })
