import { PhoneNumberType } from '@nessie/schemas'
import {
  cancelSmsApplication, createSmsApplication, refreshSmsApplicationStatus, saveSmsApplicationDraft, SmsDomainError,
  SmsLegalAddress, submitSmsApplication, uploadSmsApplicationDocument,
} from '@nessie/team-admin'
import { z } from 'zod'
import {
  createSmsApplicationAddress, startSmsApplicationVerification,
} from '../../services/comms/sms-application-actions.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { smsAdminTool } from './sms-tool.js'

const write = { effect: 'write', scope: 'clients_write', openWorld: true } as const
const country = z.string().regex(/^[A-Z]{2}$/)
const applicationId = z.string().uuid().describe('The application ID from nessie_clients_sms_directory.')
const revision = z.number().int().nonnegative().describe('The current revision from nessie_clients_sms_directory.')
const idempotencyKey = z.string().uuid()
const draftFields = {
  applicationId, revision, fields: z.record(z.string().max(2000)), documentIds: z.array(z.string().uuid()).max(30),
  contactEmail: z.string().email().nullable().optional(), registeredCountry: country.optional(),
}

const smsFiles = (context: McpToolContext) => {
  if (!context.fileService) throw new SmsDomainError('FILE_STORAGE_UNAVAILABLE', 503)
  return context.fileService
}

const ApplicationActionSchema = z.enum(['submit', 'refresh', 'cancel', 'verification_start'])

export const smsApplicationTools = (): McpToolDefinition[] => [
  smsAdminTool({
    ...write, name: 'application_start', title: 'Start a phone number application',
    description: 'Start or resume an application for the chosen country and rental type after checking '
      + 'nessie_clients_sms_countries (mode eligibility). The default rental type is mobile. '
      + 'Supply a business ID from nessie_clients_sms_directory or set newBusiness to true.',
  }, { country, numberType: PhoneNumberType.optional(),
    businessId: z.string().uuid().optional(), newBusiness: z.literal(true).optional() },
  async (input, { sms, actor }) => {
    if (Boolean(input.businessId) === Boolean(input.newBusiness)) {
      return { code: 'INVALID_INPUT', error: 'Supply either businessId or newBusiness.' }
    }
    return { id: (await createSmsApplication(sms, actor, { ...input, businessId: input.businessId ?? null })).id }
  }),
  smsAdminTool({
    ...write, name: 'application_save', title: 'Save an SMS application draft or validated details',
    description: 'Save SMS application details (`validate`: true by default to validate and save; set `validate`: false to save an incomplete draft). '
      + 'Use the current revision and requirements from nessie_clients_sms_directory.',
  }, { ...draftFields, validate: z.boolean().optional() }, async (input, { sms, actor }) => {
    const { validate, ...body } = input
    return { id: (await saveSmsApplicationDraft(sms, actor, body, validate !== false)).id }
  }),
  smsAdminTool({
    ...write, name: 'application_address_create', title: 'Add an SMS business address',
    description: 'Add a legal address to the business on an application from nessie_clients_sms_directory. '
      + 'Reuse the same idempotency key when retrying the same address.',
  }, { applicationId, ...SmsLegalAddress.shape, idempotencyKey }, ({ applicationId, ...details }, { sms, actor }) =>
    createSmsApplicationAddress(sms, actor, applicationId, details)),
  smsAdminTool({
    ...write, name: 'application_document_upload', title: 'Add an SMS regulatory document',
    description: 'Add evidence using the document kind and attributes from nessie_clients_sms_directory. '
      + 'If the requirement needs a file, supply a PDF, JPEG, or PNG as base64, up to 5,000,000 decoded bytes.',
  }, { applicationId, revision, name: z.string().trim().min(1).max(200), kind: z.string().min(1).max(100),
    contentType: z.enum(['application/pdf', 'image/jpeg', 'image/png']).optional(),
    contentBase64: z.string().min(1).max(Math.ceil(5000000 / 3) * 4).optional(),
    attributes: z.record(z.union([z.string().max(2000), z.array(z.string().uuid()).max(10)])) },
  (input, { sms, actor, context }) => uploadSmsApplicationDocument(sms, actor, smsFiles(context), input)),
  smsAdminTool({
    ...write, name: 'application_action', title: 'Submit, refresh, cancel or verify an SMS application',
    description: 'Act on an SMS application: `action` submit (requires `revision`, `idempotencyKey`, `contactEmail`), '
      + 'refresh (poll carrier decision), cancel (requires `revision`), or verification_start (requires `revision`; returns hosted verification URL).',
  }, {
    action: ApplicationActionSchema,
    applicationId,
    revision: revision.optional(),
    idempotencyKey: idempotencyKey.optional(),
    contactEmail: z.string().email().optional(),
  }, async (input, { sms, actor, context }) => {
    if (input.action === 'refresh') {
      return { id: (await refreshSmsApplicationStatus(sms, actor, input.applicationId)).id }
    }
    if (input.revision === undefined) {
      return { code: 'INVALID_INPUT', error: 'Supply revision for this action.' }
    }
    if (input.action === 'cancel') {
      const { id } = await cancelSmsApplication(sms, actor, {
        applicationId: input.applicationId, revision: input.revision,
      })
      return { id }
    }
    if (input.action === 'verification_start') {
      return startSmsApplicationVerification(sms, actor, input.applicationId, input.revision)
    }
    if (!input.idempotencyKey || !input.contactEmail) {
      return { code: 'INVALID_INPUT', error: 'Supply idempotencyKey and contactEmail to submit.' }
    }
    return submitSmsApplication(sms, actor, smsFiles(context), {
      applicationId: input.applicationId,
      revision: input.revision,
      idempotencyKey: input.idempotencyKey,
      contactEmail: input.contactEmail,
    })
  }),
]
