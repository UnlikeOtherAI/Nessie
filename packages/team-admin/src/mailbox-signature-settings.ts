import { randomUUID } from 'node:crypto'
import type { MailboxSignatureSetting, Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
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
 * organisation sets the switch until an address makes its own choice.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type SignatureMailboxKind = 'mailbox' | 'comms' | 'agent'
export type SignatureMailboxRef = { kind: SignatureMailboxKind; mailboxId: string }

export const mailboxSignatureEnabled = (row: { enabled: boolean | null } | null | undefined, applyToAll: boolean) =>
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
  return resolveSettings(db, input.organizationId, row)
}

const resolveSettings = async (db: Db, organizationId: string,
  row: MailboxSignatureSetting | null,
): Promise<MailboxSignatureSettings & { source: 'company' | 'address' }> => {
  const template = row?.enabled == null
    ? await db.emailSignatureTemplate.findUnique({ where: { organizationId }, select: { applyToAll: true } })
    : null
  return {
    source: row?.enabled == null ? 'company' : 'address',
    agentIdentity: row?.agentIdentity === 'person' ? 'person' : 'agent',
    agentSubtitle: row?.agentSubtitle ?? null,
    contactUserId: row?.contactUserId ?? null,
    enabled: mailboxSignatureEnabled(row, template?.applyToAll ?? true),
  }
}

/** Merge a partial write into the stored settings. The caller has already decided the writer may manage the mailbox. */
export const writeMailboxSignatureSettings = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string | null; userId: string; kind: SignatureMailboxKind;
    mailboxId: string; write: UpdateMailboxSignatureSettingsBody },
): Promise<MailboxSignatureSettings> => {
  const write = UpdateMailboxSignatureSettingsBodySchema.parse(input.write)
  if (write.contactUserId && !await tx.organizationMember.findFirst({ where: {
    organizationId: input.organizationId, userId: write.contactUserId, deactivatedAt: null,
  }, select: { userId: true } })) throw new MailboxSignatureSettingsError('CONTACT_NOT_MEMBER')
  const data = {
    ...(write.enabled === undefined ? {} : { enabled: write.enabled }),
    ...(write.agentIdentity === undefined ? {} : { agentIdentity: write.agentIdentity }),
    ...(write.contactUserId === undefined ? {} : { contactUserId: write.contactUserId }),
    ...(write.agentSubtitle === undefined ? {} : { agentSubtitle: write.agentSubtitle?.trim() || null }),
    updatedById: input.userId,
  }
  const saved = await tx.mailboxSignatureSetting.upsert({
    where: { mailboxKind_mailboxId: { mailboxKind: input.kind, mailboxId: input.mailboxId } },
    create: { ...data, mailboxId: input.mailboxId, mailboxKind: input.kind, organizationId: input.organizationId },
    update: data,
  })
  const settings = await resolveSettings(tx, input.organizationId, saved)
  await writeAuditEntryInTransaction(tx, { organizationId: input.organizationId, teamId: input.teamId,
    actorType: 'user', actorId: input.userId, action: 'mail.signature.settings.updated',
    resourceType: input.kind === 'agent' ? 'agent_mailbox' : `${input.kind}_connection`,
    resourceId: input.mailboxId, outcome: 'success', requestId: randomUUID(),
    metadata: { enabled: settings.enabled, source: settings.source, agentIdentity: settings.agentIdentity } })
  return settings
}

/** GET/PUT /api/v1/identity/accounts/:accountId/signature — the same access rule as the account's mail-sync settings. */
export const mailConnectionSignatureSettings = async (
  prisma: PrismaClient, viewer: MailConnectionSettingsViewer, target: { id: string; kind: AccountKind },
  write?: UpdateMailboxSignatureSettingsBody, actor?: AuthorizedActionContext,
  privateSelection?: ReadonlySet<string>,
): Promise<{ settings: MailboxSignatureSettings; address: string } | 'forbidden' | null> =>
  withMailConnectionSettingsAccess(prisma, viewer, target, actor, async (tx, access) => {
    if (privateSelection && access.ownerUserId !== null) {
      const selected = access.kind === 'mailbox' ? privateSelection.has(`mailbox:${access.id}`)
        : privateSelection.has(`gmail:${access.id}`) || privateSelection.has(`microsoft:${access.id}`)
      if (!selected) return null
    }
    if (write && !access.canManage) return 'forbidden' as const
    const settings = write
      ? await writeMailboxSignatureSettings(tx, { organizationId: viewer.organizationId, teamId: viewer.teamId,
        userId: viewer.userId, kind: access.kind, mailboxId: access.id, write })
      : await readMailboxSignatureSettings(tx, { organizationId: viewer.organizationId,
        kind: access.kind, mailboxId: access.id })
    return { address: access.address, settings: { ...settings, canManage: access.canManage } }
  })
