import { ClientsManagementOperationSchema, decodeCrmRevisionFields,
  type ClientsManagementOperation } from '@nessie/schemas'

type Management = ClientsManagementOperation['management']

/** The one canonical argument representation the API dispatch receives. */
export const canonicalClientsManagement = (tool: string, input: Record<string, unknown>): Management => {
  const { management } = ClientsManagementOperationSchema.parse({ operation: 'client_management',
    management: { tool, input } })
  if (management.tool === 'clients_crm_record_write')
    management.input.record = decodeCrmRevisionFields(management.input.record)
  else if (management.tool === 'clients_crm_schema_write') {
    const value = management.input
    if ('field' in value) value.field = decodeCrmRevisionFields(value.field)
    else if ('archive' in value) value.archive = decodeCrmRevisionFields(value.archive)
    else value.definition = decodeCrmRevisionFields(value.definition)
  } else if (management.tool === 'clients_crm_profile_write') {
    const value = management.input
    if ('installation' in value) value.installation = decodeCrmRevisionFields(value.installation)
    else if ('mapping' in value) value.mapping = decodeCrmRevisionFields(value.mapping)
  } else if (management.tool === 'clients_crm_watch' && management.input.action === 'save')
    management.input.watch = decodeCrmRevisionFields(management.input.watch)
  return management
}
