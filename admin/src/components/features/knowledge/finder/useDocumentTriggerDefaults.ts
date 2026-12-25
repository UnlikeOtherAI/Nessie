import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useAgents } from '../../../../facades/agents/queries'
import { useChannels } from '../../../../facades/channels/hooks'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { isTicketTargetChannel } from '../../triggers/ticket-trigger-form'
import type { DefaultTarget } from '../../triggers/trigger-config'

export type DocumentTarget = Pick<KnowledgePageRecord, 'id' | 'kind' | 'spaceId' | 'title'>

/**
 * What the Triggers editor opens with when a folder or page is chosen: only this project's channels, because a
 * document trigger watches the spaces of its channel's project, and the agents already in a public channel here first.
 * Shared by the Finder's dialog and the apps' Admin screen.
 */
export const useDocumentTriggerDefaults = (page: DocumentTarget | undefined, projectId: string | null) => {
  const { t } = useTranslation('knowledgeFinder')
  const agentsQuery = useAgents()
  const channelsQuery = useChannels()
  const agents = useMemo(() => agentsQuery.data ?? [], [agentsQuery.data])
  const channels = useMemo(() => channelsQuery.data ?? [], [channelsQuery.data])
  const projectChannels = useMemo(
    () => channels.filter((channel) => channel.projectId === projectId),
    [channels, projectId],
  )
  const reviewRooms = useMemo(() => projectChannels.filter(isTicketTargetChannel), [projectChannels])
  const ready = useMemo(
    () => agents.filter((agent) => agent.channelIds.some((id) => reviewRooms.some((room) => room.id === id))),
    [agents, reviewRooms],
  )
  const offered = ready.length > 0 ? ready : agents
  const first = offered[0]
  const defaultTarget = useMemo<DefaultTarget | undefined>(() => {
    if (!first || !page) return undefined
    const folder = page.kind === 'folder'
    return {
      agentId: first.id,
      targetChannelId: reviewRooms.find((room) => first.channelIds.includes(room.id))?.id,
      targetKind: 'agent',
      prefill: {
        document: folder
          ? { folderPageId: page.id, spaceId: page.spaceId }
          : { pageIds: [page.id], spaceId: page.spaceId },
        name: folder ? t('reviewChangesInFolder', { title: page.title }) : t('reviewChangesToDocument', { title: page.title }),
        triggerType: 'document_changed',
      },
    }
  }, [first, page, reviewRooms, t])

  return {
    agents: offered,
    channels: projectChannels,
    defaultTarget,
    // The editor seeds its draft once, from what it is given when it opens, so it
    // opens only once the page, agents and channels it prefills from have loaded.
    loaded: Boolean(page) && agentsQuery.isSuccess && channelsQuery.isSuccess,
  }
}
