import type { HubSpotSyncGroup } from '@nessie/schemas'
import type { SyncProvider, SyncRecord } from './protocol.js'

/** Visible affiliations enrich a match preview, without becoming stored CRM data. */
export const withCompanyContext = async (
  record: SyncRecord,
  group: HubSpotSyncGroup,
  provider: SyncProvider,
): Promise<SyncRecord> => {
  if (!['contacts', 'deals', 'tickets'].includes(group)) return record
  const associations = (await provider.associations(group, record.id)).filter(
    (entry) => entry.group === 'companies',
  )
  const companies: string[] = []
  for (const entry of associations.slice(0, 5)) {
    const company = await provider.get('companies', entry.id, ['name', 'domain'])
    if (company) companies.push(company.label)
  }
  if (typeof record.values.company === 'string') companies.push(record.values.company)
  return { ...record, companies: [...new Set(companies)] }
}
