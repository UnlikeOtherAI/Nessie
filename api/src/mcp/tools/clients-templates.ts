import {
  MessageTemplateCreateSchema, MessageTemplateListQuerySchema, MessageTemplateUpdateSchema,
  MessageTemplateVariantTranslateSchema, MessageTemplateVariantWriteSchema, OutreachWhatsAppSubmitSchema,
} from '@nessie/schemas'
import { listMessageTemplates, readMessageTemplate } from '@nessie/team-admin'
import { z } from 'zod'

import { createTemplate, translateTemplateVariant, updateTemplate,
  writeTemplateVariant } from '../../services/comms/outreach/templates.js'
import { submitWhatsAppVariant } from '../../services/comms/whatsapp-templates/submit.js'
import type { McpToolDefinition } from '../tool-context.js'
import { withOutreach } from './clients-outreach-runtime.js'

const templateId = z.string().uuid().describe('A template id from nessie_clients_template_list or create.')

export const clientsTemplateTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_template_list', title: 'List message templates', effect: 'read',
    description: 'Find saved wording by channel. Each template names its fields and language variants.',
    inputSchema: MessageTemplateListQuerySchema.shape,
    run: (context, input) => withOutreach(context, 'clients_read', async (_, scope) => ({
      templates: await listMessageTemplates(context.prisma, scope, MessageTemplateListQuerySchema.parse(input)),
    })),
  },
  {
    name: 'nessie_clients_template_get', title: 'Read a message template', effect: 'read',
    description: 'Read a template’s exact wording, merge fields and every variant’s provider approval state.',
    inputSchema: { templateId },
    run: (context, input) => withOutreach(context, 'clients_read', async (_, scope) => ({
      template: await readMessageTemplate(context.prisma, scope, templateId.parse(input.templateId)),
    })),
  },
  {
    name: 'nessie_clients_template_create', title: 'Create a message template', effect: 'write',
    description: 'Create reusable service or marketing wording with typed merge fields and channel/language variants.',
    inputSchema: { template: MessageTemplateCreateSchema },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) => ({
      template: await createTemplate(clients.outreach, context.actorContext, scope,
        MessageTemplateCreateSchema.parse(input.template)),
    })),
  },
  {
    name: 'nessie_clients_template_update', title: 'Edit a message template', effect: 'write',
    description: 'Change a template’s name, purpose, fields or source language, or archive and restore it.',
    inputSchema: { templateId, patch: MessageTemplateUpdateSchema },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) => ({
      template: await updateTemplate(clients.outreach, context.actorContext, scope,
        templateId.parse(input.templateId), MessageTemplateUpdateSchema.parse(input.patch)),
    })),
  },
  {
    name: 'nessie_clients_template_variant_save', title: 'Save template wording', effect: 'write',
    description: 'Save exact wording for one channel and language. Email needs a subject. An approved WhatsApp '
      + 'variant keeps sending while its edit becomes a new draft.',
    inputSchema: { templateId, variant: MessageTemplateVariantWriteSchema },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) => ({
      template: await writeTemplateVariant(clients.outreach, context.actorContext, scope,
        templateId.parse(input.templateId), MessageTemplateVariantWriteSchema.parse(input.variant)),
    })),
  },
  {
    name: 'nessie_clients_template_variant_translate', title: 'Translate template wording', effect: 'write',
    description: 'Translate a source variant through the team’s configured policy. A translation changing merge '
      + 'fields is refused and nothing is saved.',
    inputSchema: { templateId, ...MessageTemplateVariantTranslateSchema.shape },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) => ({
      template: await translateTemplateVariant(clients.outreach, context.actorContext, scope,
        templateId.parse(input.templateId), MessageTemplateVariantTranslateSchema.parse({
          channel: input.channel, language: input.language,
        })),
    })),
  },
  {
    name: 'nessie_clients_template_whatsapp_submit', title: 'Submit WhatsApp wording for approval',
    effect: 'write', openWorld: true,
    description: 'Submit a saved WhatsApp variant through this deployment’s configured provider. '
      + 'Read the template again for approval status. This does not send a customer message.',
    inputSchema: { templateId, variantId: z.string().uuid(), ...OutreachWhatsAppSubmitSchema.shape },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) => {
      if (!clients.whatsapp) return { code: 'OUTREACH_WHATSAPP_UNAVAILABLE',
        error: 'WhatsApp is not set up on this deployment' }
      const body = OutreachWhatsAppSubmitSchema.parse({ category: input.category, endpointId: input.endpointId })
      return { variant: await submitWhatsAppVariant(context.prisma, clients.whatsapp.client, scope,
        context.actorContext, { ...body, templateId: templateId.parse(input.templateId),
          variantId: z.string().uuid().parse(input.variantId) }) }
    }),
  },
]
