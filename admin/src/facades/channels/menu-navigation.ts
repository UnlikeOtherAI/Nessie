import { AgentDmNavigationRecordSchema } from '@nessie/schemas'
import { useSavedProductRead } from '../../hooks/useSavedProductRead'
import { channelKeys } from './keys'
import { useChannels } from './hooks'
import { useMemo } from 'react'
import { channelNavigationDisplay, ChannelNavigationSchema } from '../../lib/navigation-read-projections'

const navigationSchema = AgentDmNavigationRecordSchema.array()
const channelNavigationSchema = ChannelNavigationSchema.array()

/** No human labels, team hierarchy or channel permissions enter this projection. */
export const useAgentDmNavigation = () => {
  const source = useChannels()
  return useSavedProductRead(channelKeys.agentNavigation, navigationSchema, source, channelKeys.all)
}

/** Reuse saved labels for navigation without hydrating the authoritative channel query. */
export const useChannelNavigation = (source: ReturnType<typeof useChannels>) => {
  const saved = useSavedProductRead(channelKeys.navigation, channelNavigationSchema, source, channelKeys.all)
  return useMemo(() => saved === undefined ? undefined : source.data ?? saved.map(channelNavigationDisplay),
    [saved, source.data])
}
