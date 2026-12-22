import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { conversationDisplayTitle } from '../../../facades/agents/conversations/conversation-presentation'
import { useConversation } from '../../../facades/threads/conversation'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { conversationPath } from '../../../lib/conversation-path'
import { formatTriggerTarget, type TriggerRegistryMaps } from './trigger-presentation'

/**
 * A trigger's Target fact: the agent and room, and — when it reports into a
 * conversation of its own — that conversation by name, as a link to it
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors). The
 * room's General thread is the room, so it adds nothing. The server answers
 * 404 alike for a conversation that is gone and one in somebody else's DM (an
 * admin reading a member's trigger), so that is said without a link; any
 * other failed read leaves the target as it is, without the conversation.
 */
type TargetProps = {
  registry: TriggerRegistryMaps
  trigger: Pick<AgentTriggerRecord, 'agentId' | 'agentName' | 'targetChannelId' | 'targetThreadId' | 'workflowInstallationId'>
}

export function useTriggerTarget({ registry, trigger }: TargetProps) {
  const { t } = useTranslation('triggers')
  const target = formatTriggerTarget(trigger, registry)
  const channel = trigger.targetChannelId ? registry.channelsById.get(trigger.targetChannelId) : undefined
  const threadId = trigger.agentId && trigger.targetThreadId !== channel?.defaultThreadId
    ? trigger.targetThreadId : undefined
  const conversation = useConversation(threadId)
  const hidden = threadId && conversation.isError && conversation.error instanceof ApiClientError
    && conversation.error.status === 404
  const record = threadId && !conversation.isError && conversation.data?.id === threadId
    && !conversation.data.isGeneral ? conversation.data : null
  return { target, hidden: hidden ? t('target.conversationHidden') : undefined,
    path: record && conversationPath(record), name: record && conversationDisplayTitle(record) }
}

export const TriggerTargetFact = (props: TargetProps) => {
  const { target, hidden, path, name } = useTriggerTarget(props)
  if (hidden) return <>{target} · <span className="text-[color:var(--tx3)]">{hidden}</span></>
  if (!path) return <>{target}</>
  return <>{target} · <Link className="admin-link" data-testid="trigger-target-conversation" to={path}>{name}</Link></>
}
