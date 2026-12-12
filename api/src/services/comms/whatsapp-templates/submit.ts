import { Prisma, type PrismaClient } from '@prisma/client'
import {
  messageTemplateVariantView,
  OutreachError,
  parseMessageTemplateVariants,
  serializeMessageTemplateVariants,
  type MessageTemplateVariantRow as VariantRow,
  type OutreachScope,
} from '@nessie/team-admin'
import {
  outreachMergeKeys,
  type AuthorizedActionContext,
  type MessageTemplateVariant,
  type OutreachMergeField,
  type OutreachProviderCategory,
} from '@nessie/schemas'

import type { WhatsAppTemplateClient, WhatsAppTemplateDefinition } from './client.js'
import { moveVariantStanding } from './standing.js'
import { approvalStateForProvider, providerTemplateRef } from './status.js'
import { requireOutreachWriter } from '../outreach/authority.js'

/**
 * Submit for approval (docs/standards/outreach.md → "WhatsApp approval"): one
 * draft WhatsApp variant goes to the provider under the business account of
 * one of the team's WhatsApp channels, and comes back `submitted` with the
 * provider's id and the positional order of its fields frozen. A later edit
 * is a new revision in draft; this one keeps its standing and, once approved,
 * keeps sending until its successor is approved.
 */

/** The provider's template name: lowercase letters, digits and underscores, one per variant revision. */
export const whatsAppTemplateName = (variantId: string): string => `nessie_${variantId.replaceAll('-', '')}`

const FIELD = /\{\{\s*([a-z][a-z0-9_]{0,39})\s*\}\}/gu

/** BCP 47 to Meta's code: `en-GB` → `en_GB`, `cs` → `cs`. */
const metaLanguage = (tag: string): string => {
  const [language, region] = tag.split('-')
  return region ? `${language!.toLowerCase()}_${region.toUpperCase()}` : language!.toLowerCase()
}

/**
 * The template as Meta is asked to approve it. Named fields become `{{1}}`,
 * `{{2}}` in the order they first appear; that order is what a send fills, so
 * it is frozen with the submission. Meta wants an example value for each,
 * and the field's own label is the one a reviewer can read.
 */
export const whatsAppTemplateDefinition = (
  variant: Pick<VariantRow, 'body' | 'id' | 'language'>,
  fields: readonly OutreachMergeField[],
  category: OutreachProviderCategory,
): { definition: WhatsAppTemplateDefinition; parameterOrder: string[] } => {
  const parameterOrder = outreachMergeKeys(variant.body)
  const text = variant.body.replace(FIELD, (_match, key: string) => `{{${parameterOrder.indexOf(key) + 1}}}`)
  const examples = parameterOrder.map((key) => fields.find((field) => field.key === key)?.label ?? key)
  return {
    definition: {
      category: category.toUpperCase() as WhatsAppTemplateDefinition['category'],
      components: [{ text, type: 'BODY', ...(examples.length > 0 ? { example: { body_text: [examples] } } : {}) }],
      language: metaLanguage(variant.language),
      name: whatsAppTemplateName(variant.id),
    },
    parameterOrder,
  }
}

/**
 * The WhatsApp channel a submission goes through: the one named, or the
 * team's only one. Submitting registers the wording with the channel's
 * business account, so the person must manage that channel, or be an
 * organisation owner or admin.
 */
const submissionChannel = async (
  prisma: PrismaClient, scope: OutreachScope, actor: AuthorizedActionContext, endpointId: string | undefined,
) => {
  const channels = await prisma.commsEndpoint.findMany({
    where: { organizationId: scope.organizationId, provider: 'whatsapp', status: 'active', teamId: scope.teamId,
      whatsappPhoneId: null, personalOwnerUserId: null,
      ...(endpointId ? { id: endpointId } : {}) },
    select: { externalAccountId: true, id: true },
  })
  if (channels.length === 0) {
    throw new OutreachError('OUTREACH_SENDER_UNAVAILABLE', 'The team has no WhatsApp channel to submit through')
  }
  if (channels.length > 1) {
    throw new OutreachError('VALIDATION_ERROR', 'Choose the WhatsApp channel to submit through',
      { endpointIds: channels.map((channel) => channel.id) })
  }
  const channel = channels[0]!
  await requireOutreachWriter(prisma, actor, scope, channel.id)
  return channel
}

export const submitWhatsAppVariant = async (
  prisma: PrismaClient,
  client: WhatsAppTemplateClient,
  scope: OutreachScope,
  actor: AuthorizedActionContext,
  input: { templateId: string; variantId: string; category: OutreachProviderCategory; endpointId?: string },
  now: () => Date = () => new Date(),
): Promise<MessageTemplateVariant> => {
  const template = await prisma.messageTemplate.findFirst({
    where: { id: input.templateId, organizationId: scope.organizationId, teamId: scope.teamId },
    select: { archivedAt: true, mergeFields: true, variants: true },
  })
  if (!template) throw new OutreachError('OUTREACH_TEMPLATE_NOT_FOUND', 'Template not found')
  const variant = parseMessageTemplateVariants(template.variants, input.templateId)
    .find((row) => row.id === input.variantId)
  if (!variant) throw new OutreachError('OUTREACH_VARIANT_NOT_FOUND', 'Variant not found')
  if (variant.channel !== 'whatsapp' || variant.approvalState !== 'draft' || template.archivedAt) {
    throw new OutreachError('OUTREACH_VARIANT_NOT_SUBMITTABLE', 'Only a draft WhatsApp wording can be submitted',
      { approvalState: variant.approvalState })
  }
  const channel = await submissionChannel(prisma, scope, actor, input.endpointId)
  const { definition, parameterOrder } = whatsAppTemplateDefinition(variant,
    template.mergeFields as OutreachMergeField[], input.category)
  let created: { accountId: string; templateId: string; status: string | null }
  try {
    const accountId = await client.accountFor(channel.externalAccountId)
    created = { accountId, ...await client.create({ accountId, definition }) }
  } catch {
    throw new OutreachError('OUTREACH_WHATSAPP_SUBMIT_FAILED', 'WhatsApp would not take the template')
  }
  // Written only if nobody submitted or edited it meanwhile: an edit is a new revision, never this row.
  const submittedAt = now()
  const moved = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM message_templates WHERE id = ${input.templateId}::uuid FOR UPDATE`)
    const current = await tx.messageTemplate.findUnique({
      where: { id: input.templateId },
      select: { variants: true },
    })
    if (!current) return false
    const variants = parseMessageTemplateVariants(current.variants, input.templateId)
    const idx = variants.findIndex((v) => v.id === variant.id && v.approvalState === 'draft' && v.revision === variant.revision)
    if (idx < 0) return false
    variants[idx] = {
      ...variants[idx]!,
      approvalState: 'submitted',
      decidedAt: null,
      parameterOrder,
      providerCategory: input.category,
      providerTemplateId: providerTemplateRef(created.accountId, created.templateId),
      rejectionReason: null,
      submittedAt,
      updatedAt: submittedAt,
    }
    await tx.messageTemplate.update({
      where: { id: input.templateId },
      data: { variants: serializeMessageTemplateVariants(variants) },
    })
    return true
  })
  if (!moved) {
    throw new OutreachError('OUTREACH_VARIANT_NOT_SUBMITTABLE', 'The wording changed while it was being submitted')
  }
  // Meta sometimes decides at once; the answer to the submission is then its first word.
  const answered = created.status ? approvalStateForProvider(created.status) : null
  if (answered) await moveVariantStanding(prisma, { approvalState: 'submitted', id: variant.id, templateId: input.templateId }, answered, null, now())
  const updatedTpl = await prisma.messageTemplate.findUniqueOrThrow({
    where: { id: input.templateId },
    select: { variants: true },
  })
  const updatedVariant = parseMessageTemplateVariants(updatedTpl.variants, input.templateId)
    .find((v) => v.id === variant.id)
  if (!updatedVariant) throw new OutreachError('OUTREACH_VARIANT_NOT_FOUND', 'Variant not found')
  return messageTemplateVariantView(updatedVariant)
}
