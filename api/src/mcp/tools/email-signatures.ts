import {
  CreateSignatureFieldBodySchema, UpdateSignatureFieldBodySchema, UpdateSignatureTemplateBodySchema,
  SIGNATURE_PICTURE_UPLOAD_MAX_BYTES, SIGNATURE_PICTURE_UPLOAD_MAX_KB, UpdateSignatureValuesBodySchema,
} from '@nessie/schemas'
import { SIGNATURE_IMAGE_MIMES } from '@nessie/team-admin'
import { z } from 'zod'

import { storeMessageUpload } from '../../services/message-upload.js'
import { requireSignatureManager, SignatureActionError } from '../../services/email-signature-company.js'
import { CLIENTS_UNAVAILABLE, clientsCall, type McpClientsRuntime } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

import { inheritedMicrosoftAccounts, selectedPrivateSources } from './clients-mail-accounts.js'

const privateAddressSelection = async (context: McpToolContext): Promise<ReadonlySet<string> | undefined> => {
  if (!context.actorContext.actionContext.agentCredentialId) return undefined
  const [selected, microsoft] = await Promise.all([
    selectedPrivateSources(context), inheritedMicrosoftAccounts(context),
  ])
  return new Set([...selected, ...microsoft.map(id => `microsoft:${id}`)])
}

const fieldId = z.string().uuid().describe('A field id from nessie_clients_signature_get.')
const userId = z.string().uuid().optional().describe('Defaults to the signed-in person.')
const valuesWrite = UpdateSignatureValuesBodySchema.extend({ userId })
const fieldUpdate = UpdateSignatureFieldBodySchema.extend({ fieldId })
const address = z.object({
  kind: z.enum(['mailbox', 'comms', 'channel', 'agent']).describe(
    'Use mailbox for a connected mailbox, comms for a Google or Microsoft account, channel for a Clients '
    + 'email channel, or agent for a hosted agent mailbox.'),
  id: z.string().uuid().describe('The id for this kind. Find channel ids with nessie_clients_channel_list '
    + 'and agent ids with nessie_agent_list.'),
})
const addressWrite = address.extend({
  enabled: z.boolean().nullable().describe('Use null to follow the company setting, true to turn it on, or false to turn it off.'),
})
const picture = z.object({
  filename: z.string().min(1).max(255),
  mime: z.enum(SIGNATURE_IMAGE_MIMES),
  contentBase64: z.string().min(1).max(4 * Math.ceil(SIGNATURE_PICTURE_UPLOAD_MAX_BYTES / 3)),
})

const withSignature = async <T>(context: McpToolContext, scope: 'clients_read' | 'clients_write',
  work: (services: NonNullable<McpClientsRuntime['signatures']>) => Promise<T>) => {
  requireScope(context.scopes, scope)
  const services = context.clients?.signatures
  if (!services) return CLIENTS_UNAVAILABLE
  return clientsCall(() => work(services))
}

export const emailSignatureTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_signature_get', title: 'Read the company signature', effect: 'read',
    description: 'Read the company email signature’s Markdown, design, default setting, custom fields and published pictures.',
    inputSchema: {},
    run: (context) => withSignature(context, 'clients_read', ({ company }) => company.overview(context.actorContext)),
  },
  {
    name: 'nessie_clients_signature_template_set', title: 'Save the company signature', effect: 'write',
    description: 'Save the company signature and its default for addresses that follow it. Use '
      + 'nessie_clients_signature_get first, write the body as Markdown with {FIELD_KEY} placeholders, and use '
      + 'nessie_clients_signature_picture_upload for new pictures. Requires an organisation owner or admin.',
    inputSchema: UpdateSignatureTemplateBodySchema.shape,
    run: (context, input) => withSignature(context, 'clients_write', ({ company }) =>
      company.saveTemplate(context.actorContext, UpdateSignatureTemplateBodySchema.parse(input))),
  },
  {
    name: 'nessie_clients_signature_field_create', title: 'Create a signature field', effect: 'write',
    description: 'Add a custom field to the company signature. The label supplies the field key unless you provide one. '
      + 'Requires an organisation owner or admin.',
    inputSchema: CreateSignatureFieldBodySchema.shape,
    run: (context, input) => withSignature(context, 'clients_write', ({ company }) =>
      company.createField(context.actorContext, CreateSignatureFieldBodySchema.parse(input))),
  },
  {
    name: 'nessie_clients_signature_field_update', title: 'Edit a signature field', effect: 'write',
    description: 'Rename or reorder a custom field from nessie_clients_signature_get. Requires an organisation owner or admin.',
    inputSchema: fieldUpdate.shape,
    run: (context, input) => withSignature(context, 'clients_write', ({ company }) => {
      const { fieldId, ...body } = fieldUpdate.parse(input)
      return company.updateField(context.actorContext, fieldId, body)
    }),
  },
  {
    name: 'nessie_clients_signature_field_delete', title: 'Delete a signature field', effect: 'delete',
    description: 'Delete a custom field from nessie_clients_signature_get and all values saved for it. '
      + 'Requires an organisation owner or admin.',
    inputSchema: { fieldId },
    run: (context, input) => withSignature(context, 'clients_write', async ({ company }) => {
      const id = fieldId.parse(input.fieldId)
      await company.deleteField(context.actorContext, id)
      return { deleted: true, fieldId: id }
    }),
  },
  {
    name: 'nessie_clients_signature_values_get', title: 'Read signature field values', effect: 'read',
    description: 'Read your own signature field values. An organisation owner or admin can name another person in the organisation.',
    inputSchema: { userId },
    run: (context, input) => withSignature(context, 'clients_read', ({ company }) =>
      company.values(context.actorContext, userId.parse(input.userId) ?? context.actorContext.actor.actorId)),
  },
  {
    name: 'nessie_clients_signature_values_set', title: 'Save signature field values', effect: 'write',
    description: 'Replace your plain-text values by field key from nessie_clients_signature_get. Include every value '
      + 'you want to keep. An organisation owner or admin can name another person in the organisation.',
    inputSchema: valuesWrite.shape,
    run: (context, input) => withSignature(context, 'clients_write', ({ company }) => {
      const { userId, values } = valuesWrite.parse(input)
      return company.values(context.actorContext, userId ?? context.actorContext.actor.actorId, { values })
    }),
  },
  {
    name: 'nessie_clients_signature_picture_upload', title: 'Upload a signature picture', effect: 'write',
    description: `Upload a PNG, JPEG, GIF or WebP as base64, up to ${SIGNATURE_PICTURE_UPLOAD_MAX_KB} KB. `
      + 'Use the returned attachment id for the logo '
      + 'or banner in nessie_clients_signature_template_set. Requires an organisation owner or admin.',
    inputSchema: picture.shape,
    run: (context, input) => withSignature(context, 'clients_write', async ({ files }) => {
      requireSignatureManager(context.actorContext)
      const { filename, mime, contentBase64 } = picture.parse(input)
      const upload = Buffer.from(contentBase64, 'base64')
      if (upload.toString('base64') !== contentBase64) {
        throw new SignatureActionError(400, 'INVALID_BASE64', 'Picture content must be canonical base64.')
      }
      if (upload.length > SIGNATURE_PICTURE_UPLOAD_MAX_BYTES) {
        throw new SignatureActionError(413, 'FILE_TOO_LARGE',
          `Signature pictures must be ${SIGNATURE_PICTURE_UPLOAD_MAX_KB} KB or smaller.`)
      }
      const stored = await storeMessageUpload(files, context.actorContext, {
        bytes: upload, mime, filename, source: 'mcp.clients.signature_picture', startedAt: Date.now(),
      })
      return { attachmentId: stored.id }
    }),
  },
  {
    name: 'nessie_clients_signature_address_get', title: 'Read an email address’s signature', effect: 'read',
    description: 'Read an address’s signature switch and rendered HTML. The preview uses your details for connected '
      + 'accounts and Clients email channels, and the configured agent identity for hosted mailboxes.',
    inputSchema: address.shape,
    run: (context, input) => withSignature(context, 'clients_read', async (services) => {
      const target = address.parse(input)
      return services.addresses.get(context.actorContext, target, await privateAddressSelection(context))
    }),
  },
  {
    name: 'nessie_clients_signature_address_set', title: 'Set an email address’s signature', effect: 'write',
    description: 'Set the switch for an address you manage. Call nessie_clients_signature_address_get first. '
      + 'Use null to follow the company setting, true to turn it on, or false to turn it off.',
    inputSchema: addressWrite.shape,
    run: (context, input) => withSignature(context, 'clients_write', async (services) => {
      const { enabled, ...target } = addressWrite.parse(input)
      return services.addresses.set(context.actorContext, target, { enabled }, await privateAddressSelection(context))
    }),
  },
]
