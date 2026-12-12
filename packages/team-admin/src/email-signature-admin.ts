import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE, writeAuditEntryInTransaction } from '@nessie/db'
import { QuotaExceededError, type FileService, type LedgerAttribution } from '@nessie/runtime'
import {
  SIGNATURE_BUILTIN_FIELD_KEYS,
  SignatureDesignSchema,
  hasSignatureContent,
  signatureFieldKeyFromLabel,
  type NamedSignature,
  type NamedSignatureBody,
  type SignatureCatalog,
  type SignatureField,
  type SignatureOverview,
  type SignatureValues,
  type UpdateSignatureTemplateBody,
} from '@nessie/schemas'

import { publishPublicEmailPicture } from './email-picture-public.js'
import {
  availableNamedSignatures,
  parseNamedEmailSignatureRow,
  signatureTemplateAttachmentIds,
} from './email-signature.js'
import {
  mailboxSignatureEnabled,
  parseMailboxSignatureSetting,
  type SignatureMailboxRef,
} from './mailbox-signature-settings.js'

// Exported through this module: the package index sits at its size cap.
export * from './email-signature-public-check.js'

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
    | 'USER_NOT_FOUND' | 'FIELD_KEY_INVALID' | 'SIGNATURE_NOT_FOUND') {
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

const signatureAudit = (tx: Prisma.TransactionClient, writer: Writer, action: string,
  resourceType: string, resourceId: string, metadata: Prisma.InputJsonValue) =>
  writeAuditEntryInTransaction(tx, { organizationId: writer.organizationId, teamId: writer.teamId ?? null,
    actorType: 'user', actorId: writer.userId, action, resourceType, resourceId, outcome: 'success',
    requestId: randomUUID(), metadata })

const lockSignatureWrites = (tx: Prisma.TransactionClient, organizationId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`email-signature:${organizationId}`}, 0))`

type StoredSignatureField = {
  id: string
  key: string
  label: string
  position: number
  createdAt: string
}

const readStoredFields = (value: unknown): StoredSignatureField[] =>
  Array.isArray(value)
    ? value
      .filter((entry): entry is StoredSignatureField =>
        Boolean(entry) && typeof entry === 'object'
        && typeof (entry as Record<string, unknown>).id === 'string'
        && typeof (entry as Record<string, unknown>).key === 'string'
        && typeof (entry as Record<string, unknown>).label === 'string'
        && typeof (entry as Record<string, unknown>).position === 'number')
      .sort((a, b) => a.position - b.position || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
    : []

const toField = (row: { id: string; key: string; label: string; position: number }): SignatureField =>
  ({ id: row.id, key: row.key, label: row.label, position: row.position })

type StoredSignatureTemplate = {
  organizationId: string
  bodyMarkdown: string
  design: unknown
  applyToAll: boolean
  fields: unknown
  updatedById: string | null
  createdAt: Date
  updatedAt: Date
}

const templateReceiptKey = (organizationId: string) => ({
  scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_TEMPLATE,
  scopeId: 'org',
  operationKey: organizationId,
})

const parseStoredTemplate = (row: {
  operationKey: string
  organizationId: string | null
  payload: unknown
  createdAt: Date
  updatedAt: Date
}): StoredSignatureTemplate => {
  const p = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
    ? row.payload as Record<string, unknown>
    : {}
  return {
    organizationId: row.organizationId ?? row.operationKey,
    bodyMarkdown: typeof p.bodyMarkdown === 'string' ? p.bodyMarkdown : '',
    design: p.design ?? null,
    applyToAll: typeof p.applyToAll === 'boolean' ? p.applyToAll : true,
    fields: Array.isArray(p.fields) ? p.fields : [],
    updatedById: typeof p.updatedById === 'string' ? p.updatedById : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

const toTemplatePayload = (tpl: Pick<StoredSignatureTemplate, 'bodyMarkdown' | 'design' | 'applyToAll' | 'fields' | 'updatedById'>): Prisma.InputJsonValue => ({
  bodyMarkdown: tpl.bodyMarkdown,
  design: tpl.design ?? null,
  applyToAll: tpl.applyToAll,
  fields: tpl.fields,
  updatedById: tpl.updatedById,
}) as unknown as Prisma.InputJsonValue

const findSignatureTemplate = async (db: Db, organizationId: string): Promise<StoredSignatureTemplate | null> => {
  const row = await db.operationReceipt.findUnique({
    where: { scopeKind_scopeId_operationKey: templateReceiptKey(organizationId) },
  })
  return row ? parseStoredTemplate(row) : null
}

const listFields = async (db: Db, organizationId: string): Promise<SignatureField[]> => {
  const tpl = await findSignatureTemplate(db, organizationId)
  return readStoredFields(tpl?.fields).map(toField)
}

/**
 * The template row and the default fields arrive together on the first read,
 * so a field an admin later deletes stays deleted.
 */
const ensureSignatureSeed = async (prisma: PrismaClient, organizationId: string): Promise<StoredSignatureTemplate> => {
  const existing = await findSignatureTemplate(prisma, organizationId)
  if (existing) return existing
  return prisma.$transaction(async (tx) => {
    await lockSignatureWrites(tx, organizationId)
    const raced = await findSignatureTemplate(tx, organizationId)
    if (raced) return raced
    const nowIso = new Date().toISOString()
    const defaultFields: StoredSignatureField[] = DEFAULT_SIGNATURE_FIELDS.map((field) => ({
      id: randomUUID(),
      ...field,
      createdAt: nowIso,
    }))
    const created = await tx.operationReceipt.create({
      data: {
        ...templateReceiptKey(organizationId),
        organizationId,
        payload: toTemplatePayload({
          bodyMarkdown: '',
          design: null,
          applyToAll: true,
          fields: defaultFields,
          updatedById: null,
        }),
      },
    })
    return parseStoredTemplate(created)
  })
}

const readSignatureCoverage = async (prisma: PrismaClient, organizationId: string,
  template: SignatureOverview['template'], readAddresses: () => Promise<SignatureMailboxRef[]>,
): Promise<SignatureOverview['coverage']> => {
  const addresses = await readAddresses()
  if (!hasSignatureContent(template) || !addresses.length) return { addresses: addresses.length, signing: 0 }
  const settings = await prisma.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.MAILBOX_SIGNATURE_SETTING,
      organizationId,
      operationKey: { in: addresses.map((address) => address.mailboxId) },
    },
    select: { scopeId: true, operationKey: true, payload: true },
  })
  const settingsByMailbox = new Map(settings.map((setting) => [
    `${setting.scopeId}:${setting.operationKey}`,
    parseMailboxSignatureSetting(setting),
  ]))
  return { addresses: addresses.length, signing: addresses.filter(({ kind, mailboxId }) =>
    mailboxSignatureEnabled(settingsByMailbox.get(`${kind}:${mailboxId}`), template.applyToAll)).length }
}

export const readSignatureOverview = async (
  prisma: PrismaClient, input: {
    organizationId: string; canManage: boolean; readAddresses: () => Promise<SignatureMailboxRef[]>
    onCoverageError: (error: unknown) => void; publicAssetUrl?: string | null
  },
): Promise<SignatureOverview> => {
  const { organizationId } = input
  const stored = await ensureSignatureSeed(prisma, organizationId)
  const template = { bodyMarkdown: stored.bodyMarkdown, design: SignatureDesignSchema.nullable().parse(stored.design),
    applyToAll: stored.applyToAll, updatedAt: stored.updatedById ? stored.updatedAt.toISOString() : null }
  const [fields, images, coverage] = await Promise.all([
    listFields(prisma, organizationId),
    readSignatureImages(prisma, organizationId, signatureTemplateAttachmentIds(template.bodyMarkdown, template.design),
      input.publicAssetUrl),
    input.canManage ? readSignatureCoverage(prisma, organizationId, template, input.readAddresses)
      .catch((error: unknown) => {
        input.onCoverageError(error)
        return null
      }) : null,
  ])
  return {
    canManage: input.canManage,
    fields,
    images,
    coverage,
    template,
  }
}

/**
 * Save the template and publish exactly the pictures it shows. Saving is the
 * admin's deliberate act of making them public: a picture the saved template
 * no longer names loses its public address in the same transaction. The route
 * passes only attachments the saving admin may open and that are pictures, and
 * `publicKeys` for those it has already copied to the store's `public/`
 * prefix — or null for a picture that must fall back to the API link because
 * the store would not serve its copy; a kept picture absent from it keeps the
 * key it had. Removing the public copies no picture holds any more is the
 * caller's step after commit.
 */
export const saveSignatureTemplate = async (
  prisma: PrismaClient,
  writer: Writer,
  input: UpdateSignatureTemplateBody & { publishedAttachmentIds: readonly string[]
    dimensions: ReadonlyMap<string, { width: number; height: number }>
    publicKeys?: ReadonlyMap<string, string | null> },
): Promise<SignatureOverview['template']> => {
  await ensureSignatureSeed(prisma, writer.organizationId)
  return prisma.$transaction(async (tx) => {
    await lockSignatureWrites(tx, writer.organizationId)
    const existing = await findSignatureTemplate(tx, writer.organizationId)
    if (!existing) throw new Error('Email signature template not seeded')
    const nextPayload = toTemplatePayload({
      bodyMarkdown: input.bodyMarkdown,
      design: input.design === undefined ? existing.design : input.design,
      applyToAll: input.applyToAll === undefined ? existing.applyToAll : input.applyToAll,
      fields: existing.fields,
      updatedById: writer.userId,
    })
    const savedRow = await tx.operationReceipt.update({
      where: { scopeKind_scopeId_operationKey: templateReceiptKey(writer.organizationId) },
      data: { payload: nextPayload },
    })
    const saved = parseStoredTemplate(savedRow)
    const design = SignatureDesignSchema.nullable().parse(saved.design)
    const publish = [...new Set(input.publishedAttachmentIds)]
    // A body-only writer leaves the current design and its already-published pictures alone.
    const designImages = input.design === undefined ? signatureTemplateAttachmentIds('', design) : []
    const retained = designImages.length ? await tx.emailSignatureImage.findMany({
      where: { organizationId: writer.organizationId, attachmentId: { in: designImages } },
      select: { attachmentId: true },
    }) : []
    const keep = [...publish, ...retained.map(({ attachmentId }) => attachmentId)]
    await syncSignatureImages(tx, writer.organizationId, keep, input)
    await signatureAudit(tx, writer, 'email.signature.template.updated', 'email_signature_template', writer.organizationId,
      { length: input.bodyMarkdown.length, publishedImages: keep.length, applyToAll: saved.applyToAll })
    return { bodyMarkdown: saved.bodyMarkdown, design, applyToAll: saved.applyToAll,
      updatedAt: saved.updatedAt.toISOString() }
  })
}

type SignaturePictures = {
  publishedAttachmentIds: readonly string[]
  dimensions: ReadonlyMap<string, { width: number; height: number }>
  publicKeys?: ReadonlyMap<string, string | null>
}

const toNamedSignature = (row: { id: string; teamId: string | null; name: string;
  bodyMarkdown: string; design: unknown; updatedAt: Date }): NamedSignature => ({
  id: row.id, scope: row.teamId ? 'team' : 'organization', name: row.name, bodyMarkdown: row.bodyMarkdown,
  design: SignatureDesignSchema.nullable().parse(row.design), updatedAt: row.updatedAt.toISOString(),
})

const readSignatureImages = async (db: Db, organizationId: string, attachmentIds: string[],
  publicAssetUrl?: string | null) => {
  if (!attachmentIds.length) return []
  const images = await db.emailSignatureImage.findMany({ where: { organizationId, attachmentId: { in: attachmentIds } },
    select: { id: true, attachmentId: true, width: true, height: true, publicKey: true } })
  const assetBase = publicAssetUrl?.trim().replace(/\/+$/, '')
  return images.map(({ id, publicKey, ...image }) => ({ ...image, imageId: id,
    ...(assetBase && publicKey ? { publicUrl: `${assetBase}/${publicKey}` } : {}) }))
}

export const readSignatureCatalog = async (prisma: PrismaClient, writer: Writer,
  publicAssetUrl?: string | null): Promise<Pick<SignatureCatalog, 'templates' | 'images' | 'signatureId'>> => {
  const [receiptRows, choice] = await Promise.all([
    prisma.operationReceipt.findMany({
      where: availableNamedSignatures(writer.organizationId, writer.teamId),
      select: { operationKey: true, scopeId: true, status: true, payload: true, updatedAt: true },
    }),
    writer.teamId ? prisma.operationReceipt.findUnique({
      where: { scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_CHOICE,
        scopeId: writer.teamId,
        operationKey: writer.userId,
      } },
      select: { status: true },
    }) : null,
  ])
  const rows = receiptRows
    .map(parseNamedEmailSignatureRow)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  const chosenId = choice?.status ?? null
  return {
    templates: rows.map(toNamedSignature),
    signatureId: chosenId && rows.some(({ id }) => id === chosenId) ? chosenId : null,
    images: await readSignatureImages(prisma, writer.organizationId,
      rows.flatMap(row => row.attachmentIds), publicAssetUrl),
  }
}

/** Run under the organisation's signature lock. A picture may be shared by several templates. */
const syncSignatureImages = async (tx: Prisma.TransactionClient, organizationId: string,
  defaultIds: readonly string[], input?: SignaturePictures) => {
  const named = await tx.operationReceipt.findMany({
    where: { scopeKind: OPERATION_RECEIPT_SCOPE.NAMED_EMAIL_SIGNATURE, scopeId: organizationId },
    select: { operationKey: true, scopeId: true, status: true, payload: true, updatedAt: true },
  })
  const keep = [...new Set([...defaultIds, ...named.flatMap(row => parseNamedEmailSignatureRow(row).attachmentIds)])]
  await tx.emailSignatureImage.deleteMany({ where: { organizationId, attachmentId: { notIn: keep } } })
  const publish = [...new Set(input?.publishedAttachmentIds)]
  if (publish.length) await tx.emailSignatureImage.createMany({ skipDuplicates: true,
    data: publish.map((attachmentId) => ({ attachmentId, organizationId })) })
  for (const attachmentId of publish) {
    const dimensions = input?.dimensions.get(attachmentId)
    const publicKey = input?.publicKeys?.get(attachmentId)
    if (dimensions || publicKey !== undefined) await tx.emailSignatureImage.updateMany({
      where: { organizationId, attachmentId }, data: { ...dimensions, publicKey } })
  }
}

const defaultSignaturePictures = async (tx: Prisma.TransactionClient, organizationId: string) => {
  const template = await findSignatureTemplate(tx, organizationId)
  return template ? signatureTemplateAttachmentIds(template.bodyMarkdown,
    SignatureDesignSchema.nullable().parse(template.design)) : []
}

export const saveNamedSignature = (prisma: PrismaClient, writer: Writer, target: { id?: string; teamId: string | null },
  input: NamedSignatureBody & SignaturePictures) => prisma.$transaction(async tx => {
  await lockSignatureWrites(tx, writer.organizationId)
  const payload = {
    teamId: target.teamId,
    name: input.name,
    bodyMarkdown: input.bodyMarkdown,
    design: input.design ?? null,
    attachmentIds: [...input.publishedAttachmentIds],
  } as unknown as Prisma.InputJsonValue
  if (target.id) {
    const updated = await tx.operationReceipt.updateMany({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.NAMED_EMAIL_SIGNATURE,
        scopeId: writer.organizationId,
        operationKey: target.id,
        status: target.teamId,
      },
      data: { payload },
    })
    if (!updated.count) throw new EmailSignatureError('SIGNATURE_NOT_FOUND')
  }
  const savedReceipt = target.id
    ? await tx.operationReceipt.findUniqueOrThrow({
      where: { scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.NAMED_EMAIL_SIGNATURE,
        scopeId: writer.organizationId,
        operationKey: target.id,
      } },
      select: { operationKey: true, scopeId: true, status: true, payload: true, updatedAt: true },
    })
    : await tx.operationReceipt.create({
      data: {
        scopeKind: OPERATION_RECEIPT_SCOPE.NAMED_EMAIL_SIGNATURE,
        scopeId: writer.organizationId,
        operationKey: randomUUID(),
        organizationId: writer.organizationId,
        status: target.teamId,
        payload,
      },
      select: { operationKey: true, scopeId: true, status: true, payload: true, updatedAt: true },
    })
  const saved = parseNamedEmailSignatureRow(savedReceipt)
  await syncSignatureImages(tx, writer.organizationId, await defaultSignaturePictures(tx, writer.organizationId), input)
  await signatureAudit(tx, writer, target.id ? 'email.signature.named.updated' : 'email.signature.named.created',
    'named_email_signature', saved.id, { teamId: target.teamId, name: saved.name })
  return toNamedSignature(saved)
})

export const deleteNamedSignature = (prisma: PrismaClient, writer: Writer, id: string, teamId: string | null) =>
  prisma.$transaction(async tx => {
    await lockSignatureWrites(tx, writer.organizationId)
    const { count } = await tx.operationReceipt.deleteMany({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.NAMED_EMAIL_SIGNATURE,
        scopeId: writer.organizationId,
        operationKey: id,
        status: teamId,
      },
    })
    if (!count) throw new EmailSignatureError('SIGNATURE_NOT_FOUND')
    await tx.operationReceipt.deleteMany({
      where: { scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_CHOICE, status: id },
    })
    await syncSignatureImages(tx, writer.organizationId, await defaultSignaturePictures(tx, writer.organizationId))
    await signatureAudit(tx, writer, 'email.signature.named.deleted', 'named_email_signature', id, { teamId })
  })

export const chooseEmailSignature = (prisma: PrismaClient, writer: Writer & { teamId: string },
  signatureId: string | null) =>
  prisma.$transaction(async tx => {
    await lockSignatureWrites(tx, writer.organizationId)
    const { teamId, userId } = writer
    const choiceKey = {
      scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_CHOICE,
      scopeId: teamId,
      operationKey: userId,
    }
    if (signatureId) {
      const template = await tx.operationReceipt.findFirst({
        where: { operationKey: signatureId, ...availableNamedSignatures(writer.organizationId, teamId) },
        select: { operationKey: true },
      })
      if (!template) throw new EmailSignatureError('SIGNATURE_NOT_FOUND')
      await tx.operationReceipt.upsert({
        where: { scopeKind_scopeId_operationKey: choiceKey },
        create: { ...choiceKey, status: signatureId },
        update: { status: signatureId },
      })
    } else {
      await tx.operationReceipt.deleteMany({ where: choiceKey })
    }
    await signatureAudit(tx, writer, 'email.signature.choice.updated', 'user', userId, { signatureId })
    return { signatureId }
  })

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
    await lockSignatureWrites(tx, writer.organizationId)
    const tpl = await findSignatureTemplate(tx, writer.organizationId)
    if (!tpl) throw new Error('Email signature template not seeded')
    const existing = readStoredFields(tpl.fields)
    const taken = new Set(existing.map((row) => row.key))
    let key = base
    if (taken.has(key)) {
      if (input.key) throw new EmailSignatureError('FIELD_KEY_TAKEN')
      for (let n = 2; taken.has(key); n += 1) key = `${base.slice(0, 64 - `_${n}`.length)}_${n}`
    }
    const maxPos = existing.reduce((acc, row) => Math.max(acc, row.position), -1)
    const created: StoredSignatureField = {
      id: randomUUID(),
      key,
      label,
      position: maxPos + 1,
      createdAt: new Date().toISOString(),
    }
    await tx.operationReceipt.update({
      where: { scopeKind_scopeId_operationKey: templateReceiptKey(writer.organizationId) },
      data: { payload: toTemplatePayload({ ...tpl, fields: [...existing, created] }) },
    })
    await signatureAudit(tx, writer, 'email.signature.field.created', 'email_signature_field', created.id, { key, label })
    return toField(created)
  })
}

export const updateSignatureField = async (
  prisma: PrismaClient, writer: Writer, fieldId: string, input: { label?: string; position?: number },
): Promise<SignatureField> => prisma.$transaction(async (tx) => {
  await lockSignatureWrites(tx, writer.organizationId)
  const tpl = await findSignatureTemplate(tx, writer.organizationId)
  const existing = readStoredFields(tpl?.fields)
  const index = existing.findIndex((row) => row.id === fieldId)
  if (!tpl || index < 0) throw new EmailSignatureError('FIELD_NOT_FOUND')
  const data = { ...(input.label !== undefined ? { label: input.label.trim() } : {}),
    ...(input.position !== undefined ? { position: input.position } : {}) }
  const updatedField: StoredSignatureField = { ...existing[index]!, ...data }
  existing[index] = updatedField
  await tx.operationReceipt.update({
    where: { scopeKind_scopeId_operationKey: templateReceiptKey(writer.organizationId) },
    data: { payload: toTemplatePayload({ ...tpl, fields: existing }) },
  })
  await signatureAudit(tx, writer, 'email.signature.field.updated', 'email_signature_field', fieldId, data)
  return toField(updatedField)
})

/** Deleting a field deletes everybody's value for it. */
export const deleteSignatureField = async (
  prisma: PrismaClient, writer: Writer, fieldId: string,
): Promise<void> => prisma.$transaction(async (tx) => {
  await lockSignatureWrites(tx, writer.organizationId)
  const tpl = await findSignatureTemplate(tx, writer.organizationId)
  const existing = readStoredFields(tpl?.fields)
  const field = existing.find((row) => row.id === fieldId)
  if (!tpl || !field) throw new EmailSignatureError('FIELD_NOT_FOUND')
  await tx.operationReceipt.update({
    where: { scopeKind_scopeId_operationKey: templateReceiptKey(writer.organizationId) },
    data: { payload: toTemplatePayload({ ...tpl, fields: existing.filter((row) => row.id !== fieldId) }) },
  })
  // Strip the deleted field id from every user's stored values in this organization.
  await tx.$executeRaw`
    UPDATE operation_receipts
    SET payload = payload - ${fieldId}, updated_at = now()
    WHERE scope_kind = 'email_signature_values' AND scope_id = ${writer.organizationId}
      AND payload ? ${fieldId}
  `
  await signatureAudit(tx, writer, 'email.signature.field.deleted', 'email_signature_field', fieldId, { key: field.key })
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
  const [tpl, receipt] = await Promise.all([
    findSignatureTemplate(prisma, input.organizationId),
    prisma.operationReceipt.findUnique({
      where: { scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_VALUES,
        scopeId: input.organizationId,
        operationKey: input.userId,
      } },
      select: { payload: true },
    }),
  ])
  const fields = readStoredFields(tpl?.fields)
  const byId = new Map(fields.map((field) => [field.id, field.key]))
  const raw = (receipt?.payload && typeof receipt.payload === 'object' && !Array.isArray(receipt.payload))
    ? receipt.payload as Record<string, unknown>
    : {}
  const values: Record<string, string> = {}
  for (const [fieldId, val] of Object.entries(raw)) {
    const key = byId.get(fieldId)
    if (key && typeof val === 'string') values[key] = val
  }
  return { userId: input.userId, values }
}

/** Replaces the person's values: a key left out or written empty is cleared. */
export const writeSignatureValues = async (
  prisma: PrismaClient, writer: Writer, input: { userId: string; values: Readonly<Record<string, string>> },
): Promise<SignatureValues> => {
  await prisma.$transaction(async (tx) => {
    await assertMember(tx, writer.organizationId, input.userId)
    const tpl = await findSignatureTemplate(tx, writer.organizationId)
    const fields = readStoredFields(tpl?.fields)
    const byKey = new Map(fields.map((field) => [field.key, field.id]))
    if (Object.keys(input.values).some((key) => !byKey.has(key))) throw new EmailSignatureError('UNKNOWN_FIELD')
    const nextPayload: Record<string, string> = {}
    const writtenKeys: string[] = []
    for (const [key, value] of Object.entries(input.values)) {
      const trimmed = value.trim()
      if (trimmed) {
        nextPayload[byKey.get(key)!] = trimmed
        writtenKeys.push(key)
      }
    }
    const valKey = {
      scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_VALUES,
      scopeId: writer.organizationId,
      operationKey: input.userId,
    }
    if (writtenKeys.length) {
      await tx.operationReceipt.upsert({
        where: { scopeKind_scopeId_operationKey: valKey },
        create: { ...valKey, organizationId: writer.organizationId, payload: nextPayload },
        update: { payload: nextPayload },
      })
    } else {
      await tx.operationReceipt.deleteMany({ where: valKey })
    }
    await signatureAudit(tx, writer, 'email.signature.values.updated', 'user', input.userId,
      { keys: writtenKeys })
  })
  return readSignatureValues(prisma, { organizationId: writer.organizationId, userId: input.userId })
}

/**
 * The public copies of a template's pictures in the object store
 * (docs/standards/email-signatures.md → "Pictures"). When the deployment
 * publishes them (`storage.publicAssetUrl`), saving the template copies every
 * picture it shows to `public/email-signature/<org>/<attachment>.<ext>` before
 * the save, and removes the copies of pictures it no longer shows after the
 * save commits. Every picture is published, not only those over the inline
 * limit: a small one still goes out as a link when an email's inline budget is
 * spent, and that link must work too.
 */

type PublicFiles = Pick<FileService, 'publishPublicObject' | 'unpublishPublicObject'>

export class SignaturePublicImageError extends Error {
  constructor(readonly attachmentIds: string[], readonly quotaExceeded: boolean) {
    super('A signature picture could not be published.')
    this.name = 'SignaturePublicImageError'
  }
}

/** The public keys this organisation's published pictures hold now. */
export const readSignaturePublicKeys = async (db: Db, organizationId: string): Promise<string[]> =>
  (await db.emailSignatureImage.findMany({ where: { organizationId, publicKey: { not: null } },
    select: { publicKey: true } })).flatMap((row) => row.publicKey ? [row.publicKey] : [])

/**
 * Copy each picture to its public key. All or nothing: when any copy fails,
 * the copies this call made that no picture held before are removed again and
 * `SignaturePublicImageError` names the pictures that failed.
 */
export const publishSignaturePublicImages = async (
  files: PublicFiles,
  input: { organizationId: string; attachments: readonly { id: string; mime: string }[]
    attribution: LedgerAttribution; previousKeys: readonly string[] },
): Promise<Map<string, string>> => {
  const published = new Map<string, string>()
  const failed: string[] = []
  let quotaExceeded = false
  for (const attachment of input.attachments) {
    try {
      const copied = await publishPublicEmailPicture(files, { kind: 'email-signature',
        organizationId: input.organizationId, id: attachment.id, attachmentId: attachment.id,
        mime: attachment.mime, attribution: input.attribution })
      if (copied) published.set(attachment.id.toLowerCase(), copied)
      else failed.push(attachment.id)
    } catch (error) {
      quotaExceeded ||= error instanceof QuotaExceededError
      failed.push(attachment.id)
    }
  }
  if (!failed.length) return published
  for (const key of published.values()) {
    if (!input.previousKeys.includes(key)) {
      await files.unpublishPublicObject(key, input.organizationId, input.attribution).catch(() => undefined)
    }
  }
  throw new SignaturePublicImageError(failed, quotaExceeded)
}

/**
 * After the save commits: remove every public copy that was held before and no
 * published picture holds now. A failure is reported, never thrown — the save
 * stands, and the object is only an unreferenced copy.
 */
export const unpublishStaleSignaturePublicImages = async (
  db: Db,
  files: PublicFiles,
  input: { organizationId: string; previousKeys: readonly string[]; attribution: LedgerAttribution
    onError: (publicKey: string, error: unknown) => void },
): Promise<string[]> => {
  if (!input.previousKeys.length) return []
  const current = new Set(await readSignaturePublicKeys(db, input.organizationId))
  const stale = [...new Set(input.previousKeys)].filter((key) => !current.has(key))
  for (const key of stale) {
    await files.unpublishPublicObject(key, input.organizationId, input.attribution)
      .catch((error: unknown) => input.onError(key, error))
  }
  return stale
}
