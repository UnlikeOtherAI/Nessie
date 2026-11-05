import type { PrismaClient } from '@prisma/client'
import {
  MessageTemplateVariantWriteSchema,
  sameOutreachMergeKeys,
  type AuditAction,
  type AuthorizedActionContext,
  type MessageTemplate,
  type MessageTemplateCreate,
  type MessageTemplateUpdate,
  type MessageTemplateVariantTranslate,
  type MessageTemplateVariantWrite,
  type OutreachSettings,
  type OutreachSettingsUpdate,
} from '@nessie/schemas'
import {
  createMessageTemplate,
  outreachTemplateSourceVariant,
  OutreachError,
  updateMessageTemplate,
  updateOutreachSettings,
  writeMessageTemplateVariant,
  type OutreachScope,
} from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import { requireOutreachWriter } from './authority.js'
import type { OutreachServices } from './services.js'

/**
 * A person's changes to the team's templates and outreach settings
 * (docs/standards/outreach.md → "Templates"): the channel's managers and the
 * organisation's owners and admins write; every member reads through the
 * `@nessie/team-admin` readers directly.
 */

const record = (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: OutreachScope, action: AuditAction,
  resource: { id: string; type: 'message_template' | 'outreach_settings' }, metadata: Record<string, unknown> = {},
): Promise<void> => emitAuditEvent(prisma, {
  action, actorContext: actor, metadata: { teamId: scope.teamId, ...metadata }, outcome: 'success',
  resourceId: resource.id, resourceType: resource.type,
})

const templateOf = (id: string) => ({ id, type: 'message_template' as const })

export const createTemplate = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, input: MessageTemplateCreate,
): Promise<MessageTemplate> => {
  await requireOutreachWriter(services.prisma, actor, scope)
  const template = await createMessageTemplate(services.prisma, scope, input)
  await record(services.prisma, actor, scope, 'comms.outreach.template_created', templateOf(template.id),
    { purpose: template.purpose, variants: template.variants.length })
  return template
}

export const updateTemplate = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, id: string,
  patch: MessageTemplateUpdate,
): Promise<MessageTemplate> => {
  await requireOutreachWriter(services.prisma, actor, scope)
  const template = await updateMessageTemplate(services.prisma, scope, id, patch)
  await record(services.prisma, actor, scope, 'comms.outreach.template_updated', templateOf(id),
    { fields: Object.keys(patch).sort() })
  return template
}

export const writeTemplateVariant = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, id: string,
  input: MessageTemplateVariantWrite,
): Promise<MessageTemplate> => {
  await requireOutreachWriter(services.prisma, actor, scope)
  const template = await writeMessageTemplateVariant(services.prisma, scope, id, input)
  await record(services.prisma, actor, scope, 'comms.outreach.variant_saved', templateOf(id),
    { channel: input.channel, language: input.language })
  return template
}

/**
 * Translate variant: the channel's wording in the template's own language,
 * translated by the team's translation as this person, saved as the new
 * language's wording. A translation that drops or invents a field is refused
 * and nothing is saved.
 */
export const translateTemplateVariant = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, id: string,
  input: MessageTemplateVariantTranslate,
): Promise<MessageTemplate> => {
  await requireOutreachWriter(services.prisma, actor, scope)
  const source = await outreachTemplateSourceVariant(services.prisma, scope, id, input.channel)
  const translate = await services.translatorFor(actor, scope.teamId)
  if (!translate) {
    throw new OutreachError('OUTREACH_TRANSLATION_UNAVAILABLE', 'Translation is not set up for this team')
  }
  const body = (await translate({ sourceText: source.body, targetLanguage: input.language })).translatedText.trim()
  const subject = source.subject
    ? (await translate({ sourceText: source.subject, targetLanguage: input.language })).translatedText.trim()
    : undefined
  if (!sameOutreachMergeKeys(source.body, body) || !sameOutreachMergeKeys(source.subject ?? '', subject ?? '')) {
    throw new OutreachError('OUTREACH_TRANSLATION_FIELDS_CHANGED', 'The translation changed the message fields',
      { language: input.language })
  }
  // A translation is held to the channel's limits as anything typed is.
  const wording = MessageTemplateVariantWriteSchema.safeParse(
    { body, channel: input.channel, language: input.language, ...(subject ? { subject } : {}) })
  if (!wording.success) {
    throw new OutreachError('OUTREACH_BODY_TOO_LONG', 'The translation is too long for this channel',
      { language: input.language })
  }
  return writeTemplateVariant(services, actor, scope, id, wording.data)
}

export const updateSettings = async (
  services: OutreachServices, actor: AuthorizedActionContext, scope: OutreachScope, patch: OutreachSettingsUpdate,
): Promise<OutreachSettings> => {
  await requireOutreachWriter(services.prisma, actor, scope)
  const settings = await updateOutreachSettings(services.prisma, scope, patch)
  await record(services.prisma, actor, scope, 'comms.outreach.settings_updated',
    { id: scope.teamId, type: 'outreach_settings' }, { fields: Object.keys(patch).sort() })
  return settings
}
