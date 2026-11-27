import { FinanceClientRefSchema, type FinanceClientRef } from '@nessie/schemas'

export type FinanceNativeDestination = 'issuer' | 'invoices' | 'credits' | 'settlements'
export const financeNativePath = (destination: FinanceNativeDestination, client?: FinanceClientRef) =>
  '/finance/live/' + destination + (client ? '?' + new URLSearchParams({ client: JSON.stringify(client) }) : '')
/** An explicit filter is all-or-nothing; malformed links never broaden to the whole team. */
export const financeNativeRouteFilter = (search: string, organizationId?: string, teamId?: string):
  { state: 'team'; client: undefined } | { state: 'client'; client: FinanceClientRef } | { state: 'invalid' } => {
  const params = new URLSearchParams(search)
  if (!params.has('client')) return { state: 'team', client: undefined }
  if (params.getAll('client').length !== 1 || !organizationId || !teamId) return { state: 'invalid' }
  try {
    const parsed = FinanceClientRefSchema.safeParse(JSON.parse(params.get('client')!))
    return parsed.success && parsed.data.organizationId === organizationId && parsed.data.teamId === teamId
      ? { state: 'client', client: parsed.data } : { state: 'invalid' }
  } catch { return { state: 'invalid' } }
}
