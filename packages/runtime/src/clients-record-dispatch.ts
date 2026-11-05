import { ClientsCrmRecordWriteInputSchema } from '@nessie/schemas'
import { deepCrmArgumentsSha256, deepCrmToolArguments } from './deepcrm-mcp-identity.js'

/** The same exact create projection is sealed at worker claim and checked by its canonical API adapter. */
export const clientsRecordCreateArgumentsHash = (input: unknown): string | null => {
  const parsed = ClientsCrmRecordWriteInputSchema.safeParse(input)
  return parsed.success && parsed.data.action === 'create'
    ? deepCrmArgumentsSha256(deepCrmToolArguments(parsed.data)) : null
}
