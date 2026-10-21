import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  SIGNATURE_BUILTIN_FIELD_KEYS,
  signatureFieldKeyFromLabel,
  type SignatureField,
  type SignatureOverview,
  type SignatureValues,
} from '@nessie/schemas'

/**
 * The company signature's template, merge fields and each person's values
 * (docs/standards/email-signatures.md). Authorization — any member reads, an
 * organisation owner or admin writes, a person their own values — is decided
 * by the route; these functions keep every write organisation-scoped and
 * audited.
 */

type Db = PrismaClient | Prisma.TransactionClient

export class EmailSignatureError extends Error {
  constructor(readonly code: 'FIELD_NOT_FOUND' | 'FIELD_KEY_TAKEN' | 'FIELD_KEY_RESERVED' | 'UNKNOWN_FIELD'
    | 'USER_NOT_FOUND' | 'FIELD_KEY_INVALID') {
    super(code)
    this.name = 'EmailSignatureError'
  }
}

/** Fields every organisation starts with; seeded once, with the template row. */
export const DEFAULT_SIGNATURE_FIELDS = [
  { key: 'POSITION', label: 'Position', position: 0 },
  { key: 'PHONE', label: 'Phone', position: 1 },
] as const

type Writer = { organizationId: string; userId: string; teamId?: string | null }

const audit = (tx: Prisma.TransactionClient, writer: Writer, action: string,
  resourceType: string, resourceId: string, metadata: Prisma.InputJsonValue) =>
  writeAuditEntryInTransaction(tx, { organizationId: writer.organizationId, teamId: writer.teamId ?? null,
    actorType: 'user', actorId: writer.userId, action, resourceType, resourceId, outcome: 'success',
    requestId: randomUUID(), metadata })

const toField = (row: { id: string; key: string; label: string; position: number }): SignatureField =>
  ({ id: row.id, key: row.key, label: row.label, position: row.position })

const listFields = async (db: Db, organizationId: string): Promise<SignatureField[]> =>
  (await db.emailSignatureField.findMany({ where: { organizationId },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] })).map(toField)

/**
 * The template row and the default fields arrive together on the first read,
 * so a field an admin later deletes stays deleted.
 */
const ensureSignatureSeed = async (prisma: PrismaClient, organizationId: string) => {
  const existing = await prisma.emailSignatureTemplate.findUnique({ where: { organizationId } })
  if (existing) return existing
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`email-signature:${organizationId}`}, 0))`
    const raced = await tx.emailSignatureTemplate.findUnique({ where: { organizationId } })
    if (raced) return raced
    await tx.emailSignatureField.createMany({ skipDuplicates: true,
      data: DEFAULT_SIGNATURE_FIELDS.map((field) => ({ ...field, organizationId })) })
    return tx.emailSignatureTemplate.create({ data: { organizationId } })
  })
}

export const readSignatureOverview = async (
  prisma: PrismaClient, input: { organizationId: string; canManage: boolean },
): Promise<SignatureOverview> => {
  const template = await ensureSignatureSeed(prisma, input.organizationId)
  return {
    canManage: input.canManage,
    fields: await listFields(prisma, input.organizationId),
    template: { bodyMarkdown: template.bodyMarkdown,
      updatedAt: template.updatedById ? template.updatedAt.toISOString() : null },
  }
}

/**
 * Save the template and publish exactly the pictures it shows. Saving is the
 * admin's deliberate act of making them public: a picture the saved template
 * no longer names loses its public address in the same transaction. The route
 * passes only attachments the saving admin may open and that are pictures.
 */
export const saveSignatureTemplate = async (
  prisma: PrismaClient,
  writer: Writer,
  input: { bodyMarkdown: string; publishedAttachmentIds: readonly string[] },
): Promise<SignatureOverview['template']> => {
  await ensureSignatureSeed(prisma, writer.organizationId)
  return prisma.$transaction(async (tx) => {
    const saved = await tx.emailSignatureTemplate.update({ where: { organizationId: writer.organizationId },
      data: { bodyMarkdown: input.bodyMarkdown, updatedById: writer.userId } })
    const keep = [...new Set(input.publishedAttachmentIds)]
    await tx.emailSignatureImage.deleteMany({ where: { organizationId: writer.organizationId,
      attachmentId: { notIn: keep } } })
    if (keep.length) await tx.emailSignatureImage.createMany({ skipDuplicates: true,
      data: keep.map((attachmentId) => ({ attachmentId, organizationId: writer.organizationId })) })
    await audit(tx, writer, 'email.signature.template.updated', 'email_signature_template', writer.organizationId,
      { length: input.bodyMarkdown.length, publishedImages: keep.length })
    return { bodyMarkdown: saved.bodyMarkdown, updatedAt: saved.updatedAt.toISOString() }
  })
}

const assertUsableKey = (key: string) => {
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(key)) throw new EmailSignatureError('FIELD_KEY_INVALID')
  if ((SIGNATURE_BUILTIN_FIELD_KEYS as readonly string[]).includes(key)) {
    throw new EmailSignatureError('FIELD_KEY_RESERVED')
  }
}

/** A label becomes a key; a taken derived key is suffixed `_2`, `_3`…, a pinned one is refused. */
export const createSignatureField = async (
  prisma: PrismaClient, writer: Writer, input: { label: string; key?: string },
): Promise<SignatureField> => {
  await ensureSignatureSeed(prisma, writer.organizationId)
  const label = input.label.trim()
  const base = input.key ?? signatureFieldKeyFromLabel(label)
  assertUsableKey(base)
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`email-signature:${writer.organizationId}`}, 0))`
    const taken = new Set((await tx.emailSignatureField.findMany({ where: { organizationId: writer.organizationId },
      select: { key: true } })).map((row) => row.key))
    let key = base
    if (taken.has(key)) {
      if (input.key) throw new EmailSignatureError('FIELD_KEY_TAKEN')
      for (let n = 2; taken.has(key); n += 1) key = `${base.slice(0, 64 - `_${n}`.length)}_${n}`
    }
    const last = await tx.emailSignatureField.aggregate({ where: { organizationId: writer.organizationId },
      _max: { position: true } })
    const created = await tx.emailSignatureField.create({ data: { organizationId: writer.organizationId, key, label,
      position: (last._max.position ?? -1) + 1 } })
    await audit(tx, writer, 'email.signature.field.created', 'email_signature_field', created.id, { key, label })
    return toField(created)
  })
}

export const updateSignatureField = async (
  prisma: PrismaClient, writer: Writer, fieldId: string, input: { label?: string; position?: number },
): Promise<SignatureField> => prisma.$transaction(async (tx) => {
  const data = { ...(input.label !== undefined ? { label: input.label.trim() } : {}),
    ...(input.position !== undefined ? { position: input.position } : {}) }
  const updated = await tx.emailSignatureField.updateMany({ where: { id: fieldId,
    organizationId: writer.organizationId }, data })
  if (updated.count !== 1) throw new EmailSignatureError('FIELD_NOT_FOUND')
  await audit(tx, writer, 'email.signature.field.updated', 'email_signature_field', fieldId, data)
  return toField(await tx.emailSignatureField.findUniqueOrThrow({ where: { id: fieldId } }))
})

/** Deleting a field deletes everybody's value for it (the foreign key cascades). */
export const deleteSignatureField = async (
  prisma: PrismaClient, writer: Writer, fieldId: string,
): Promise<void> => prisma.$transaction(async (tx) => {
  const field = await tx.emailSignatureField.findFirst({ where: { id: fieldId,
    organizationId: writer.organizationId }, select: { key: true } })
  if (!field) throw new EmailSignatureError('FIELD_NOT_FOUND')
  await tx.emailSignatureField.delete({ where: { id: fieldId } })
  await audit(tx, writer, 'email.signature.field.deleted', 'email_signature_field', fieldId, { key: field.key })
})

const assertMember = async (db: Db, organizationId: string, userId: string) => {
  const member = await db.organizationMember.findFirst({ where: { organizationId, userId, deactivatedAt: null },
    select: { userId: true } })
  if (!member) throw new EmailSignatureError('USER_NOT_FOUND')
}

export const readSignatureValues = async (
  prisma: PrismaClient, input: { organizationId: string; userId: string },
): Promise<SignatureValues> => {
  await assertMember(prisma, input.organizationId, input.userId)
  const rows = await prisma.emailSignatureValue.findMany({ where: input,
    select: { value: true, field: { select: { key: true } } } })
  return { userId: input.userId, values: Object.fromEntries(rows.map((row) => [row.field.key, row.value])) }
}

/** Replaces the person's values: a key left out or written empty is cleared. */
export const writeSignatureValues = async (
  prisma: PrismaClient, writer: Writer, input: { userId: string; values: Readonly<Record<string, string>> },
): Promise<SignatureValues> => {
  await prisma.$transaction(async (tx) => {
    await assertMember(tx, writer.organizationId, input.userId)
    const fields = await tx.emailSignatureField.findMany({ where: { organizationId: writer.organizationId },
      select: { id: true, key: true } })
    const byKey = new Map(fields.map((field) => [field.key, field.id]))
    if (Object.keys(input.values).some((key) => !byKey.has(key))) throw new EmailSignatureError('UNKNOWN_FIELD')
    await tx.emailSignatureValue.deleteMany({ where: { organizationId: writer.organizationId, userId: input.userId } })
    const data = Object.entries(input.values).filter(([, value]) => value.trim())
      .map(([key, value]) => ({ fieldId: byKey.get(key)!, organizationId: writer.organizationId,
        userId: input.userId, value: value.trim() }))
    if (data.length) await tx.emailSignatureValue.createMany({ data })
    await audit(tx, writer, 'email.signature.values.updated', 'user', input.userId,
      { keys: data.map((row) => fields.find((field) => field.id === row.fieldId)!.key) })
  })
  return readSignatureValues(prisma, { organizationId: writer.organizationId, userId: input.userId })
}
