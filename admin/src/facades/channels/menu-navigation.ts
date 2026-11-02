import { AgentDmNavigationRecordSchema } from '@nessie/schemas'
import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { channelKeys } from './keys'
import { useChannels } from './hooks'

const navigationSchema = AgentDmNavigationRecordSchema.array()

/** No human labels, team hierarchy or channel permissions enter this projection. */
export const useAgentDmNavigation = () => {
  const source = useChannels()
  return useSavedProductRead(channelKeys.agentNavigation, navigationSchema, source, channelKeys.all)
}
