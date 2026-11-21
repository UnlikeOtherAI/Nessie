import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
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
 * Microsoft account (`comms`) and a hosted agent mailbox (`agent`). The
 * organisation sets the switch until an address has its own settings.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type SignatureMailboxKind = 'mailbox' | 'comms' | 'agent'
export type SignatureMailboxRef = { kind: SignatureMailboxKind; mailboxId: string }

export const mailboxSignatureEnabled = (row: { enabled: boolean } | undefined, applyToAll: boolean) =>
  row?.enabled ?? applyToAll

export class MailboxSignatureSettingsError extends Error {
  constructor(readonly code: 'CONTACT_NOT_MEMBER') {
    super('The contact person must be an active member of this organisation.')
    this.name = 'MailboxSignatureSettingsError'
  }
}

export const readMailboxSignatureSettings = async (
  db: Db, input: SignatureMailboxRef & { organizationId: string },
): Promise<MailboxSignatureSettings> => {
  const row = await db.mailboxSignatureSetting.findUnique({
    where: { mailboxKind_mailboxId: { mailboxKind: input.kind, mailboxId: input.mailboxId } },
  })
  if (!row) {
    const template = await db.emailSignatureTemplate.findUnique({ where: { organizationId: input.organizationId },
      select: { applyToAll: true } })
    return { ...DEFAULT_MAILBOX_SIGNATURE_SETTINGS, source: 'company',
      enabled: mailboxSignatureEnabled(undefined, template?.applyToAll ?? true) }
  }
  return {
    source: 'address',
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
  const current = await readMailboxSignatureSettings(tx, input)
  const next = {
    enabled: write.enabled ?? current.enabled,
    agentIdentity: write.agentIdentity ?? current.agentIdentity,
    contactUserId: write.contactUserId === undefined ? current.contactUserId : write.contactUserId,
    agentSubtitle: write.agentSubtitle === undefined ? current.agentSubtitle : write.agentSubtitle,
  }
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
  return { ...next, source: 'address' }
}

/** GET/PUT /api/accounts/:accountId/signature — the same access rule as the account's mail-sync settings. */
export const mailConnectionSignatureSettings = async (
  prisma: PrismaClient, viewer: MailConnectionSettingsViewer, target: { id: string; kind: AccountKind },
  write?: UpdateMailboxSignatureSettingsBody, actor?: AuthorizedActionContext,
): Promise<MailboxSignatureSettings | 'forbidden' | null> =>
  withMailConnectionSettingsAccess(prisma, viewer, target, actor, async (tx, access) => {
    if (!write) return { ...await readMailboxSignatureSettings(tx, { organizationId: viewer.organizationId,
      kind: access.kind, mailboxId: access.id }), canManage: access.canManage }
    if (!access.canManage) return 'forbidden' as const
    return { ...await writeMailboxSignatureSettings(tx, { organizationId: viewer.organizationId, teamId: viewer.teamId,
      userId: viewer.userId, kind: access.kind, mailboxId: access.id, write }), canManage: true }
  })
