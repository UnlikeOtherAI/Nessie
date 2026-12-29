import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgents } from '../../../facades/agents/hooks'
import { agentDisplayName, agentDisplayRole } from '../../../facades/agents/agent-display-name'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useUsers } from '../../../facades/users/hooks'
import type { AgentRecord, UserRecord } from '../../../lib/api-client'
import { selectAddressableAgents, type Recipient } from '../../../lib/channel-compose-recipients'
import type { MentionEntity } from '../../shared/MentionInput'
import { mentionableUsers } from './mention-invite'

const recipientName = (
  recipient: Recipient,
  usersById: Map<string, UserRecord>,
  agentsById: Map<string, AgentRecord>,
  unknownUser: string,
  unknownAgent: string,
): string => recipient.kind === 'user'
  ? usersById.get(recipient.id)?.displayName ?? unknownUser
  : agentsById.get(recipient.id)?.name ?? unknownAgent

/** The address book offered by the new-conversation composer. */
export const useChannelConversationAddressBook = (viewerId: string | undefined, recipients: Recipient[]) => {
  const { t } = useTranslation('channels')
  const { t: tCommon } = useTranslation('common')
  const { t: tAgents } = useTranslation('agents')
  const isAdmin = useIsOrganizationAdmin()
  const people = useUsers()
  const allUsers = useMemo(() => mentionableUsers(people.data ?? []), [people.data])
  // `all` includes addressable system agents omitted from the default list.
  const roster = useAgents({ scope: 'all' })
  const { data: allAgents = [] } = roster

  const viewer = useMemo(
    () => allUsers.find((user) => user.id === viewerId) ?? null,
    [allUsers, viewerId],
  )
  const users = useMemo<UserRecord[]>(
    () => [...(viewer ? [viewer] : []), ...allUsers.filter((user) => user.id !== viewerId)],
    [allUsers, viewer, viewerId],
  )
  const selfOption = useMemo(
    () => viewer ? { label: t('compose.selfRecipient', { name: viewer.displayName }), userId: viewer.id } : null,
    [t, viewer],
  )
  const usersById = useMemo(() => new Map(users.map((user) => [user.id, user])), [users])
  const agents = useMemo(
    () => selectAddressableAgents(allAgents, { isAdmin, viewerUserId: viewerId }).map((agent) => ({
      ...agent,
      name: agentDisplayName(agent, tAgents),
      role: agentDisplayRole(agent, tAgents),
    })),
    [allAgents, isAdmin, tAgents, viewerId],
  )
  const agentsById = useMemo(
    () => new Map<string, AgentRecord>(agents.map((agent) => [agent.id, agent])),
    [agents],
  )
  const mentionEntities = useMemo<MentionEntity[]>(
    () => recipients.map((recipient) => ({
      detail: recipient.kind === 'user' ? 'person' : 'agent',
      id: recipient.id,
      name: recipientName(recipient, usersById, agentsById,
        tCommon('unknownUser'), tCommon('unknownAgent')),
      trigger: '@',
      type: recipient.kind,
    })),
    [agentsById, recipients, tCommon, usersById],
  )

  // A restored chip may outlive its person or agent. Never drop it silently or start a new chat
  // with an unverified recipient. An already posted message has its own immutable retry address.
  const unavailable = recipients.some(({ kind, id }) => kind === 'user'
    ? people.isSuccess && !usersById.has(id)
    : roster.isSuccess && !agentsById.has(id))
  const blocked = unavailable || recipients.some(({ kind }) => kind === 'user'
    ? !people.isSuccess : !roster.isSuccess)
  return { agents, blocked, mentionEntities, people, roster, selfOption, unavailable, users }
}
