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
export const TriggerTargetFact = ({ registry, trigger }: {
  registry: TriggerRegistryMaps
  trigger: Pick<AgentTriggerRecord, 'agentId' | 'agentName' | 'targetChannelId' | 'targetThreadId' | 'workflowInstallationId'>
}) => {
  const { t } = useTranslation('triggers')
  const target = formatTriggerTarget(trigger, registry)
  const channel = trigger.targetChannelId ? registry.channelsById.get(trigger.targetChannelId) : undefined
  const threadId = trigger.agentId && trigger.targetThreadId !== channel?.defaultThreadId
    ? trigger.targetThreadId : undefined
  const conversation = useConversation(threadId)
  if (!threadId) return <>{target}</>
  if (conversation.isError) {
    const hidden = conversation.error instanceof ApiClientError && conversation.error.status === 404
    return hidden
      ? <>{target} · <span className="text-[color:var(--tx3)]">{t('target.conversationHidden')}</span></>
      : <>{target}</>
  }
  const record = conversation.data?.id === threadId ? conversation.data : null
  if (!record || record.isGeneral) return <>{target}</>
  return (
    <>
      {target} · <Link className="admin-link" data-testid="trigger-target-conversation" to={conversationPath(record)}>
        {conversationDisplayTitle(record)}
      </Link>
    </>
  )
}
