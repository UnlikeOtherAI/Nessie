import type { HubSpotSyncGroup } from '@nessie/schemas'
import { isActivity } from './protocol.js'

/** Each relationship is owned by its child group and read once in that direction. */
export const associationTargets = (group: HubSpotSyncGroup): HubSpotSyncGroup[] => {
  if (group === 'contacts') return ['companies']
  if (group === 'deals') return ['companies', 'contacts']
  if (group === 'tickets') return ['companies', 'contacts', 'deals']
  if (group === 'tasks' || group === 'notes' || isActivity(group))
    return ['companies', 'contacts', 'deals', 'tickets']
  return []
}
export const deepCrmRelation = (from: HubSpotSyncGroup, to: HubSpotSyncGroup): string | null => {
  if (isActivity(from)) return 'activity_about'
  if (from === 'tasks') return 'task_about'
  if (from === 'notes') return 'note_about'
  const relations: Partial<Record<HubSpotSyncGroup, Partial<Record<HubSpotSyncGroup, string>>>> = {
    contacts: { companies: 'person_works_at' },
    deals: { companies: 'deal_for_company', contacts: 'deal_contacts' },
    tickets: { companies: 'ticket_company', contacts: 'ticket_person', deals: 'ticket_deal' },
  }
  return relations[from]?.[to] ?? null
}
export type SyncAssociation = { group: HubSpotSyncGroup; id: string }
