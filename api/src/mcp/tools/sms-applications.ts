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

export const smsApplicationTools = (): McpToolDefinition[] => [
  smsAdminTool({
    ...write, name: 'application_start', title: 'Start a phone number application',
    description: 'Start or resume an application for the chosen country and rental type after checking '
      + 'nessie_clients_sms_eligibility. The default rental type is mobile. '
      + 'Supply a business ID from nessie_clients_sms_directory or set newBusiness to true.',
  }, { country, numberType: PhoneNumberType.optional(),
    businessId: z.string().uuid().optional(), newBusiness: z.literal(true).optional() },
  async (input, { sms, actor }) => {
    if (Boolean(input.businessId) === Boolean(input.newBusiness)) {
      return { code: 'INVALID_INPUT', error: 'Supply either businessId or newBusiness.' }
    }
    return { id: (await createSmsApplication(sms, actor, { ...input, businessId: input.businessId ?? null })).id }
  }),
  ...(['draft', 'save'] as const).map((action) => smsAdminTool({
    ...write, name: `application_${action}`, title: action === 'draft' ? 'Save an SMS draft' : 'Save SMS application details',
    description: (action === 'draft' ? 'Save incomplete application details.' : 'Validate and save application details.')
      + ' Use the current revision and requirements from nessie_clients_sms_directory. Supply all field keys '
      + 'and string values as a JSON object and the current document IDs as an array.',
  }, draftFields, async (input, { sms, actor }) => ({
    id: (await saveSmsApplicationDraft(sms, actor, input, action === 'save')).id,
  }))),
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
    ...write, name: 'application_submit', title: 'Submit an SMS application',
    description: 'Submit a saved application to the carrier for review. Read its current revision with '
      + 'nessie_clients_sms_directory and reuse the same idempotency key when retrying.',
  }, { applicationId, revision, idempotencyKey, contactEmail: z.string().email() },
  (input, { sms, actor, context }) => submitSmsApplication(sms, actor, smsFiles(context), input)),
  smsAdminTool({
    ...write, name: 'application_refresh', title: 'Refresh an SMS application',
    description: 'Check the carrier’s current decision and update the application. Read the result with '
      + 'nessie_clients_sms_directory.',
  }, { applicationId }, async (input, { sms, actor }) => ({
    id: (await refreshSmsApplicationStatus(sms, actor, input.applicationId)).id,
  })),
  smsAdminTool({
    ...write, name: 'application_cancel', title: 'Cancel an SMS application',
    description: 'Cancel an unused application using its current revision from nessie_clients_sms_directory.',
  }, { applicationId, revision }, async (input, { sms, actor }) => ({
    id: (await cancelSmsApplication(sms, actor, input)).id,
  })),
  smsAdminTool({
    ...write, name: 'application_verification_start', title: 'Start SMS identity verification',
    description: 'Request the carrier’s verification address for a person to open and complete. '
      + 'Check hosted support with nessie_clients_sms_status and read the application with nessie_clients_sms_directory.',
  }, { applicationId, revision }, (input, { sms, actor }) =>
    startSmsApplicationVerification(sms, actor, input.applicationId, input.revision)),
]
