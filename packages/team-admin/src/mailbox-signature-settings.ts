import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE, writeAuditEntryInTransaction } from '@nessie/db'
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

export type MailboxSignatureSettingRecord = {
  enabled: boolean | null
  agentIdentity: string
  contactUserId: string | null
  agentSubtitle: string | null
  updatedById: string | null
}

export const parseMailboxSignatureSetting = (row: { payload: unknown } | null): MailboxSignatureSettingRecord | null => {
  if (!row) return null
  const p = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
    ? row.payload as Record<string, unknown>
    : {}
  return {
    enabled: typeof p.enabled === 'boolean' ? p.enabled : null,
    agentIdentity: p.agentIdentity === 'person' ? 'person' : 'agent',
    contactUserId: typeof p.contactUserId === 'string' ? p.contactUserId : null,
    agentSubtitle: typeof p.agentSubtitle === 'string' ? p.agentSubtitle : null,
    updatedById: typeof p.updatedById === 'string' ? p.updatedById : null,
  }
}

export const readMailboxSignatureSettings = async (
  db: Db, input: SignatureMailboxRef & { organizationId: string },
): Promise<MailboxSignatureSettings> => {
  const row = await db.operationReceipt.findUnique({
    where: {
      scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.MAILBOX_SIGNATURE_SETTING,
        scopeId: input.kind,
        operationKey: input.mailboxId,
      },
    },
    select: { payload: true },
  })
  return resolveSettings(db, input.organizationId, parseMailboxSignatureSetting(row))
}

const resolveSettings = async (db: Db, organizationId: string,
  row: MailboxSignatureSettingRecord | null,
): Promise<MailboxSignatureSettings & { source: 'company' | 'address' }> => {
  const templateRow = row?.enabled == null
    ? await db.operationReceipt.findUnique({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_TEMPLATE,
          scopeId: 'org',
          operationKey: organizationId,
        },
      },
      select: { payload: true },
    })
    : null
  const tplPayload = templateRow?.payload && typeof templateRow.payload === 'object' && !Array.isArray(templateRow.payload)
    ? templateRow.payload as { applyToAll?: unknown }
    : null
  const applyToAll = typeof tplPayload?.applyToAll === 'boolean' ? tplPayload.applyToAll : true
  return {
    source: row?.enabled == null ? 'company' : 'address',
    agentIdentity: row?.agentIdentity === 'person' ? 'person' : 'agent',
    agentSubtitle: row?.agentSubtitle ?? null,
    contactUserId: row?.contactUserId ?? null,
    enabled: mailboxSignatureEnabled(row, applyToAll),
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
  const key = {
    scopeKind: OPERATION_RECEIPT_SCOPE.MAILBOX_SIGNATURE_SETTING,
    scopeId: input.kind,
    operationKey: input.mailboxId,
  }
  const existingRow = await tx.operationReceipt.findUnique({
    where: { scopeKind_scopeId_operationKey: key },
    select: { payload: true },
  })
  const existing = parseMailboxSignatureSetting(existingRow)
  const merged: MailboxSignatureSettingRecord = {
    enabled: write.enabled === undefined ? (existing?.enabled ?? null) : write.enabled,
    agentIdentity: write.agentIdentity === undefined ? (existing?.agentIdentity ?? 'agent') : write.agentIdentity,
    contactUserId: write.contactUserId === undefined ? (existing?.contactUserId ?? null) : write.contactUserId,
    agentSubtitle: write.agentSubtitle === undefined
      ? (existing?.agentSubtitle ?? null)
      : (write.agentSubtitle?.trim() || null),
    updatedById: input.userId,
  }
  await tx.operationReceipt.upsert({
    where: { scopeKind_scopeId_operationKey: key },
    create: {
      ...key,
      id: randomUUID(),
      organizationId: input.organizationId,
      payload: merged as unknown as Prisma.InputJsonValue,
    },
    update: { payload: merged as unknown as Prisma.InputJsonValue },
  })
  const settings = await resolveSettings(tx, input.organizationId, merged)
  await writeAuditEntryInTransaction(tx, { organizationId: input.organizationId, teamId: input.teamId,
    actorType: 'user', actorId: input.userId, action: 'mail.signature.settings.updated',
    resourceType: input.kind === 'agent' ? 'agent_mailbox' : `${input.kind}_connection`,
    resourceId: input.mailboxId, outcome: 'success', requestId: randomUUID(),
    metadata: { enabled: settings.enabled, source: settings.source, agentIdentity: settings.agentIdentity } })
  return settings
}

/** GET/PUT /api/accounts/:accountId/signature — the same access rule as the account's mail-sync settings. */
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
