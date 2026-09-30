import type { HubSpotSyncGroup } from '@nessie/schemas'
import { CustomerProviderError } from '../comms/customer-provider.js'
import { HubSpotSyncError, type SyncProvider } from './protocol.js'

/** A damaged/unreadable history item remains reviewable and can be skipped. */
export const readPreviewRecord = async (
  provider: SyncProvider,
  group: HubSpotSyncGroup,
  id: string,
  fields: string[],
) => {
  try {
    return { record: await provider.get(group, id, fields), errorCode: null }
  } catch (error) {
    if (error instanceof HubSpotSyncError) return { record: null, errorCode: error.code }
    if (error instanceof CustomerProviderError) return { record: null, errorCode: `CRM_${error.code}` }
    throw error
  }
}
