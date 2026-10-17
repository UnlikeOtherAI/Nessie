import { useOpenRoute } from '../navigation/useOpenRoute'
import { useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { ChannelMessageFeed } from '../components/features/channels/ChannelMessageFeed'
import { useFeedItems } from '../components/features/channels/useFeedItems'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { communicationHistoryPath, useAgentCommunication } from '../facades/agents/communications'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { useAuthSession } from '../providers/AuthSessionProvider'
import type { AgentRecord, ThreadMessageRecord } from '../lib/api-client'

const noAction = () => undefined
const plainText = (text: string) => text
const noAgents = new Map<string, AgentRecord>()

/** Historical briefs and replies use the chat feed, with Copy as the only message action. */
export const AgentCommunicationPage = () => {
  const { agentId, communicationId } = useParams<{ agentId: string; communicationId: string }>()
  const { t } = useTranslation('agentConversations')
  const { t: tShell } = useTranslation('shell')
  const { token, me } = useAuthSession()
  const navigate = useOpenRoute()
  const navigation = usePhoneNavigation()
  const query = useAgentCommunication(agentId, communicationId)
  const detail = query.isError ? undefined : query.data
  const messages = useMemo<ThreadMessageRecord[]>(() => detail?.messages.map((message) => ({
    ...message, role: 'assistant', attachmentCount: 0,
    ...(message.notice ? { metadata: { agentPresentationNotice: message.notice } } : {}),
  })) ?? [], [detail])
  const feedItems = useFeedItems(messages)
  const identities = useMemo(() => new Map(detail?.participants.map((person) => [person.id, person]) ?? []), [detail])
  const fallback = communicationHistoryPath(agentId ?? '')
  const back = () => {
    if (navigation) navigation.back({ fallback })
    else void navigate(fallback)
  }
  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="agent-communication-detail">
      <ScreenHeader title={detail?.title ?? t('panel.title')} backLabel={tShell('navigation.parents.backConversations')} onBack={back} />
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-2" data-testid="agent-communication-scroll">
        <QueryState
          emptyLabel={t('body.noMessagesYet')}
          errorLabel={t('exchange.loadFailed')}
          isEmpty={Boolean(detail && messages.length === 0)}
          loadingLabel={t('list.loading')}
          query={query}
        >
          {() => <ChannelMessageFeed follow={false} scopeKey={communicationId}
            readOnly authorIdentities={identities}
            channelId={detail?.channel.id ?? null}
            agentById={noAgents} agentMap={noAgents}
            editingContent="" editingMessageId={null}
            feedItems={feedItems}
            isPersonalAssistantConversation={false}
            meAvatar={{}} meDisplayName={me?.user.displayName ?? ''} meUserId={me?.user.id ?? ''}
            optimisticMessages={[]} pendingMessages={[]}
            renderContent={plainText} token={token} updatePending={false}
            onAddReaction={noAction} onCancelEdit={noAction} onChangeEditingContent={noAction}
            onConfirmDelete={noAction} onStartEdit={noAction} onSubmitEdit={noAction}
          />}
        </QueryState>
        {!query.isError && detail?.outcome ? (
          <p className="px-4 py-2 text-sm text-[color:var(--tx2)]">{t(`status.${detail.outcome}`)}</p>
        ) : null}
      </div>
    </div>
  )
}
