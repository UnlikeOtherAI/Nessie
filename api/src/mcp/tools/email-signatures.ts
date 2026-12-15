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

const withSignature = async <T>(
  context: McpToolContext,
  scope: 'clients_read' | 'clients_write',
  work: (services: NonNullable<McpClientsRuntime['signatures']>) => Promise<T>,
) => {
  requireScope(context.scopes, scope)
  const services = context.clients?.signatures
  if (!services) return CLIENTS_UNAVAILABLE
  return clientsCall(() => work(services))
}

const SignatureGetMode = z.enum(['company', 'values', 'address']).default('company')
const SignatureFieldAction = z.enum(['create', 'update', 'delete'])

export const emailSignatureTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_signature_get', title: 'Read email signature, field values or address preview', effect: 'read',
    description: 'Read email signature state: mode `company` (default) reads the company template, design, default '
      + 'switch, custom fields and pictures; mode `values` (optional `userId`) reads a person’s field values; '
      + 'mode `address` (with `address: { kind, id }`) reads one address’s switch and rendered HTML preview.',
    inputSchema: {
      mode: SignatureGetMode.optional(),
      userId,
      address: address.optional(),
    },
    run: (context, input) => withSignature(context, 'clients_read', async (services) => {
      const mode = SignatureGetMode.parse(input.mode)
      if (mode === 'company') return services.company.overview(context.actorContext)
      if (mode === 'values') {
        const target = userId.parse(input.userId) ?? context.actorContext.actor.actorId
        return services.company.values(context.actorContext, target)
      }
      const target = address.parse(input.address)
      return services.addresses.get(context.actorContext, target, await privateAddressSelection(context))
    }),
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
    name: 'nessie_clients_signature_field_write', title: 'Create, update or delete a signature field', effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    description: 'Manage company signature custom fields (`action`: create, update or delete; org owner/admin). '
      + 'create takes label (and optional key); update takes fieldId plus label and/or position; '
      + 'delete takes fieldId, removes all saved values for it, and uses the delete runner.',
    inputSchema: {
      action: SignatureFieldAction,
      fieldId: fieldId.optional(),
      label: CreateSignatureFieldBodySchema.shape.label.optional(),
      key: CreateSignatureFieldBodySchema.shape.key,
      position: UpdateSignatureFieldBodySchema.shape.position,
    },
    run: (context, input) => withSignature(context, 'clients_write', async ({ company }) => {
      const action = SignatureFieldAction.parse(input.action)
      if (action === 'create') {
        return company.createField(context.actorContext, CreateSignatureFieldBodySchema.parse({
          label: input.label,
          ...(input.key !== undefined ? { key: input.key } : {}),
        }))
      }
      const id = fieldId.parse(input.fieldId)
      if (action === 'update') {
        return company.updateField(context.actorContext, id, UpdateSignatureFieldBodySchema.parse({
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.position !== undefined ? { position: input.position } : {}),
        }))
      }
      await company.deleteField(context.actorContext, id)
      return { deleted: true, fieldId: id }
    }),
  },
  {
    name: 'nessie_clients_signature_values_set', title: 'Save signature field values', effect: 'write',
    description: 'Replace your plain-text values by field key from nessie_clients_signature_get. Include every value '
      + 'you want to keep. An organisation owner or admin can name another person in the organisation.',
    inputSchema: valuesWrite.shape,
    run: (context, input) => withSignature(context, 'clients_write', ({ company }) => {
      const { userId: targetUserId, values } = valuesWrite.parse(input)
      return company.values(context.actorContext, targetUserId ?? context.actorContext.actor.actorId, { values })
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
    name: 'nessie_clients_signature_address_set', title: 'Set an email address’s signature', effect: 'write',
    description: 'Set the switch for an address you manage. Call nessie_clients_signature_get (mode address) first. '
      + 'Use null to follow the company setting, true to turn it on, or false to turn it off.',
    inputSchema: addressWrite.shape,
    run: (context, input) => withSignature(context, 'clients_write', async (services) => {
      const { enabled, ...target } = addressWrite.parse(input)
      return services.addresses.set(context.actorContext, target, { enabled }, await privateAddressSelection(context))
    }),
  },
]
