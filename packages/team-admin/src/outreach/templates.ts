import {
  Prisma,
  type MessageTemplate as MessageTemplateRow,
  type MessageTemplateVariant as MessageTemplateVariantRow,
  type PrismaClient,
} from '@prisma/client'
import {
  OUTREACH_BUILTIN_MERGE_KEYS,
  OutreachMergeFieldSchema,
  OutreachProviderCategorySchema,
  outreachMalformedTokens,
  outreachMergeKeys,
  type MessageTemplate,
  type MessageTemplateCreate,
  type MessageTemplateListQuery,
  type MessageTemplateUpdate,
  type MessageTemplateVariant,
  type MessageTemplateVariantWrite,
  type OutreachApprovalState,
  type OutreachChannel,
  type OutreachMergeField,
  type OutreachPurpose,
} from '@nessie/schemas'
import { z } from 'zod'

import { OutreachError, type OutreachDb, type OutreachScope, type OutreachTeamScope } from './errors.js'

/**
 * A team's message templates (docs/standards/outreach.md → "Templates"): one
 * function each for the route, the agent's `clients_template_list` and the
 * batch setup. Who may write is the caller's rule; what a template may say,
 * and which revision of a wording is current, is decided here.
 */

type TemplateRow = MessageTemplateRow & { variants: MessageTemplateVariantRow[] }

const LIST_LIMIT = 200

const nameKeyOf = (name: string): string => name.trim().toLowerCase()

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

const nameTaken = () => new OutreachError('OUTREACH_TEMPLATE_NAME_TAKEN', 'The team has a template with this name')

const templateNotFound = () => new OutreachError('OUTREACH_TEMPLATE_NOT_FOUND', 'Template not found')

/** The fields a template declares; a row that does not parse declares none. */
export const outreachTemplateMergeFields = (row: Pick<MessageTemplateRow, 'mergeFields'>): OutreachMergeField[] => {
  const parsed = z.array(OutreachMergeFieldSchema).safeParse(row.mergeFields)
  return parsed.success ? parsed.data : []
}

/** A wording may name only the recipient's name and the fields its template declares, each well formed. */
const checkWordingFields = (fields: readonly OutreachMergeField[], texts: readonly string[]): void => {
  const declared = new Set<string>([...OUTREACH_BUILTIN_MERGE_KEYS, ...fields.map((field) => field.key)])
  const malformed = [...new Set(texts.flatMap(outreachMalformedTokens))]
  const undeclared = [...new Set(texts.flatMap(outreachMergeKeys))].filter((key) => !declared.has(key))
  if (malformed.length > 0 || undeclared.length > 0) {
    throw new OutreachError('OUTREACH_MERGE_FIELD_INVALID', 'A field is not one this template declares',
      { malformed, undeclared })
  }
}

const slot = (row: Pick<MessageTemplateVariantRow, 'channel' | 'language'>): string => `${row.channel}:${row.language}`

/**
 * The wordings a template shows: the newest revision of each channel ×
 * language, and beside it an older approved WhatsApp revision while it is the
 * one still sending.
 */
export const currentTemplateVariants = (rows: readonly MessageTemplateVariantRow[]): MessageTemplateVariantRow[] => {
  const newest = new Set<string>()
  const approved = new Set<string>()
  const shown: MessageTemplateVariantRow[] = []
  for (const row of [...rows].sort((left, right) => right.revision - left.revision)) {
    const key = slot(row)
    if (!newest.has(key)) {
      newest.add(key)
      shown.push(row)
      if (row.approvalState === 'approved') approved.add(key)
    } else if (row.approvalState === 'approved' && !approved.has(key)) {
      approved.add(key)
      shown.push(row)
    }
  }
  return shown.sort((left, right) => left.channel.localeCompare(right.channel)
    || left.language.localeCompare(right.language) || right.revision - left.revision)
}

const iso = (value: Date | null): string | null => value?.toISOString() ?? null

const variantView = (row: MessageTemplateVariantRow): MessageTemplateVariant => ({
  approvalState: row.approvalState as OutreachApprovalState,
  body: row.body,
  channel: row.channel as OutreachChannel,
  decidedAt: iso(row.decidedAt),
  id: row.id,
  language: row.language,
  parameterOrder: row.parameterOrder,
  providerCategory: OutreachProviderCategorySchema.safeParse(row.providerCategory).data ?? null,
  providerTemplateId: row.providerTemplateId,
  rejectionReason: row.rejectionReason,
  revision: row.revision,
  subject: row.subject,
  submittedAt: iso(row.submittedAt),
  updatedAt: row.updatedAt.toISOString(),
})

export const messageTemplateView = (row: TemplateRow, channel?: OutreachChannel): MessageTemplate => ({
  archivedAt: iso(row.archivedAt),
  createdAt: row.createdAt.toISOString(),
  defaultLanguage: row.defaultLanguage,
  id: row.id,
  mergeFields: outreachTemplateMergeFields(row),
  name: row.name,
  purpose: row.purpose as OutreachPurpose,
  updatedAt: row.updatedAt.toISOString(),
  variants: currentTemplateVariants(row.variants)
    .filter((variant) => !channel || variant.channel === channel).map(variantView),
})

const templateWhere = (scope: OutreachTeamScope, id: string): Prisma.MessageTemplateWhereInput =>
  ({ id, organizationId: scope.organizationId, teamId: scope.teamId })

const loadTemplate = async (db: OutreachDb, scope: OutreachTeamScope, id: string): Promise<TemplateRow> => {
  const row = await db.messageTemplate.findFirst({ where: templateWhere(scope, id), include: { variants: true } })
  if (!row) throw templateNotFound()
  return row
}

/** The template with its row held, so two writes of its wordings never pick the same revision. */
const lockTemplate = async (
  tx: Prisma.TransactionClient, scope: OutreachTeamScope, id: string,
): Promise<TemplateRow> => {
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM message_templates
     WHERE id = ${id}::uuid AND organization_id = ${scope.organizationId}::uuid AND team_id = ${scope.teamId}::uuid
       FOR UPDATE
  `)
  return loadTemplate(tx, scope, id)
}

/**
 * The team's templates by name. Asked for one channel, a template appears
 * only with wordings for it, and shows only those.
 */
export const listMessageTemplates = async (
  db: OutreachDb, scope: OutreachTeamScope, query: MessageTemplateListQuery,
): Promise<MessageTemplate[]> => {
  const rows = await db.messageTemplate.findMany({
    where: { organizationId: scope.organizationId, teamId: scope.teamId,
      ...(query.includeArchived ? {} : { archivedAt: null }),
      ...(query.channel ? { variants: { some: { channel: query.channel } } } : {}) },
    include: { variants: true },
    orderBy: [{ nameKey: 'asc' }, { id: 'asc' }],
    take: LIST_LIMIT,
  })
  return rows.map((row) => messageTemplateView(row, query.channel))
}

export const readMessageTemplate = async (db: OutreachDb, scope: OutreachTeamScope, id: string):
Promise<MessageTemplate> => messageTemplateView(await loadTemplate(db, scope, id))

const initialState = (channel: OutreachChannel): OutreachApprovalState =>
  channel === 'whatsapp' ? 'draft' : 'not_required'

export const createMessageTemplate = async (
  prisma: PrismaClient, scope: OutreachScope, input: MessageTemplateCreate,
): Promise<MessageTemplate> => {
  const fields = input.mergeFields ?? []
  const variants = input.variants ?? []
  if (new Set(variants.map(slot)).size !== variants.length) {
    throw new OutreachError('VALIDATION_ERROR', 'Write each channel and language once')
  }
  for (const variant of variants) checkWordingFields(fields, [variant.body, variant.subject ?? ''])
  try {
    const row = await prisma.messageTemplate.create({
      data: {
        createdByUserId: scope.userId,
        defaultLanguage: input.defaultLanguage,
        mergeFields: fields as Prisma.InputJsonValue,
        name: input.name.trim(),
        nameKey: nameKeyOf(input.name),
        organizationId: scope.organizationId,
        purpose: input.purpose,
        teamId: scope.teamId,
        variants: { create: variants.map((variant) => ({ approvalState: initialState(variant.channel),
          body: variant.body, channel: variant.channel, language: variant.language,
          subject: variant.subject ?? null })) },
      },
      include: { variants: true },
    })
    return messageTemplateView(row)
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken()
    throw error
  }
}

/**
 * A template's own fields. Its declared fields may change only while every
 * current wording still names nothing it no longer declares.
 */
export const updateMessageTemplate = async (
  prisma: PrismaClient, scope: OutreachTeamScope, id: string, patch: MessageTemplateUpdate, now: Date = new Date(),
): Promise<MessageTemplate> => {
  try {
    return await prisma.$transaction(async (tx) => {
      const template = await lockTemplate(tx, scope, id)
      if (patch.mergeFields) {
        checkWordingFields(patch.mergeFields, currentTemplateVariants(template.variants)
          .flatMap((variant) => [variant.body, variant.subject ?? '']))
      }
      await tx.messageTemplate.update({ where: { id: template.id }, data: {
        ...(patch.name ? { name: patch.name.trim(), nameKey: nameKeyOf(patch.name) } : {}),
        ...(patch.purpose ? { purpose: patch.purpose } : {}),
        ...(patch.mergeFields ? { mergeFields: patch.mergeFields as Prisma.InputJsonValue } : {}),
        ...(patch.defaultLanguage ? { defaultLanguage: patch.defaultLanguage } : {}),
        ...(patch.archived === undefined ? {} : { archivedAt: patch.archived ? template.archivedAt ?? now : null }),
      } })
      return messageTemplateView(await loadTemplate(tx, scope, id))
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken()
    throw error
  }
}

/**
 * One channel × language's wording. SMS and email wordings are edited in
 * place; a WhatsApp wording is edited in place only until it is submitted,
 * and after that every edit is a new revision in `draft`, so the approved one
 * keeps sending until its successor is approved.
 */
export const writeMessageTemplateVariant = async (
  prisma: PrismaClient, scope: OutreachTeamScope, templateId: string, input: MessageTemplateVariantWrite,
): Promise<MessageTemplate> => prisma.$transaction(async (tx) => {
  const template = await lockTemplate(tx, scope, templateId)
  if (template.archivedAt) throw new OutreachError('VALIDATION_ERROR', 'Restore the template before changing it')
  checkWordingFields(outreachTemplateMergeFields(template), [input.body, input.subject ?? ''])
  const newest = template.variants.filter((variant) => slot(variant) === slot(input))
    .sort((left, right) => right.revision - left.revision)[0]
  const wording = { body: input.body, subject: input.subject ?? null }
  if (newest && (input.channel !== 'whatsapp' || newest.approvalState === 'draft')) {
    await tx.messageTemplateVariant.update({ where: { id: newest.id }, data: wording })
  } else {
    await tx.messageTemplateVariant.create({ data: { ...wording, approvalState: initialState(input.channel),
      channel: input.channel, language: input.language, revision: (newest?.revision ?? 0) + 1, templateId } })
  }
  // The template changed when one of its wordings did.
  await tx.messageTemplate.update({ where: { id: template.id }, data: { updatedAt: new Date() } })
  return messageTemplateView(await loadTemplate(tx, scope, templateId))
})

/** The wording a channel's other languages are translated from: the template's own language, newest first. */
export const outreachTemplateSourceVariant = async (
  db: OutreachDb, scope: OutreachTeamScope, templateId: string, channel: OutreachChannel,
): Promise<MessageTemplateVariantRow> => {
  const template = await loadTemplate(db, scope, templateId)
  const source = currentTemplateVariants(template.variants)
    .find((variant) => variant.channel === channel && variant.language === template.defaultLanguage)
  if (!source) {
    throw new OutreachError('OUTREACH_VARIANT_NOT_FOUND', 'Write the template in its own language for this channel first')
  }
  return source
}
