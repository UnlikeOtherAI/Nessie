import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import type { AgentMessage, AgentMessagePage } from '@nessie/schemas'
import { useAgentActivity, useAgentChildren } from '../../../../facades/agents/hooks'
import { agentKeys } from '../../../../facades/agents/keys'
import { pagedListParamNames } from '../../../../facades/pagination/cursor-trail'
import { usePagedList, usePagedListReset } from '../../../../facades/pagination/usePagedList'
import type { AgentRecord } from '../../../../lib/api-client'
import { PageBody, Section } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { QueryState } from '../../../shared/QueryState'
import { AgentMessagePreview } from '../AgentMessagePreview'
import { AgentRunFailuresPanel } from '../AgentRunFailuresPanel'
import { SubAgentTree } from '../SubAgentTree'
import { ToolExecutionLog } from '../ToolExecutionLog'
import { AgentConversationList } from '../conversations/AgentConversationList'

const foldSummaryClass = 'cursor-pointer text-sm font-medium text-[color:var(--tx2)]'

/** A fold whose content mounts on first open, so a closed one costs no read. */
const LazyFold = ({ children, summary, testId }: { children: ReactNode; summary: string; testId: string }) => {
  const [opened, setOpened] = useState(false)
  return (
    <details data-testid={testId} onToggle={(event) => { if (event.currentTarget.open) setOpened(true) }}>
      <summary className={foldSummaryClass}>{summary}</summary>
      {opened ? children : null}
    </details>
  )
}

const messagePrefix = 'agentMessages-'
const messageParams = pagedListParamNames(messagePrefix)

/**
 * The raw message log, folded: it repeats what Conversations already shows,
 * and whether to keep it at all is a decision the plan leaves open (§12.4), so
 * it stays reachable here rather than being deleted.
 */
export function useAgentMessages(agentId: string) {
  const [params] = useSearchParams()
  const resetMessagePage = usePagedListReset(messagePrefix)
  // The first page after Previous can have a backward cursor even at page zero.
  const canRestart = params.get(messageParams.scope) === agentId && Boolean(params.get(messageParams.cursor))
  const messageList = usePagedList<AgentMessage, AgentMessagePage>({ preferenceKey: 'agent-messages',
    items: (page) => page.items,
    paramPrefix: messagePrefix,
    path: `/api/v1/agents/${agentId}/messages`,
    queryKey: agentKeys.messages(agentId),
    scope: agentId,
  })
  return { canRestart, messageList, resetMessagePage }
}

const MessageDetails = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('agentPage')
  const { canRestart, messageList, resetMessagePage } = useAgentMessages(agentId)
  const messages = messageList.items
  // A page can contain no visible rows and still lead to more history.
  const emptyPage = messages.length === 0 && (messageList.canNext || messageList.canPrevious)
  return (
    <div className="mt-3 grid gap-4">
      <QueryState
        errorLabel={t('activity.messagePageUnavailable')}
        loadingLabel={t('activity.loadingMessages')}
        query={messageList.query}
      >
        {() => emptyPage ? null : <AgentMessagePreview messages={messages} />}
      </QueryState>
      {messageList.query.isError ? canRestart && (
        <button className="admin-button admin-button-secondary w-fit" onClick={resetMessagePage} type="button">
          {t('activity.restartNewest')}
        </button>
      ) : (
        <PaginationFooter
          canNext={messageList.canNext}
          canPrevious={messageList.canPrevious}
          className="pt-4"
          label={messageList.query.isPending
            ? t('activity.loadingMessagesLabel')
            : messages.length === 0
              ? t('activity.noVisibleMessages')
              : t(messages.length === 1 ? 'activity.visibleMessageOne' : 'activity.visibleMessages', { count: messages.length })}
          onPageChange={messageList.onPageChange}
          onPageSizeChange={messageList.onPageSizeChange}
          page={messageList.page}
          pageCount={messageList.pageCount}
          pageSize={messageList.pageSize}
        />
      )}
    </div>
  )
}

const ToolLog = ({ agentId }: { agentId: string }) => {
  const { t: common } = useTranslation('common')
  const query = useAgentActivity(agentId)
  const activity = query.data
  return (
    <div className="mt-3">
      <QueryState query={query} errorLabel={common('activity.loadError')} loadingLabel={common('activity.loading')}>
        {() => <ToolExecutionLog entries={activity?.recentToolCalls.length
          ? activity.recentToolCalls
          : activity?.currentRun?.toolCalls ?? []} />}
      </QueryState>
    </div>
  )
}

/**
 * Activity, opened from Advanced: what this agent has done — its conversations
 * (ticket and document threads folded), the unattended runs that failed, the
 * helpers it started (only when it has any), and two technical folds: the tool
 * log and the raw message details. What it is doing now is said above every
 * tab, and what failed is announced on About, which links here.
 */
export const AgentActivityTab = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agentPage')
  const navigate = useOpenRoute()
  const helpers = useAgentChildren(agent.id)

  return (
    <PageBody>
      <Section title={t('activity.conversations')}>
        <AgentConversationList activity agentId={agent.id} key={agent.id} />
      </Section>
      <Section title={t('activity.failedRuns')}>
        <AgentRunFailuresPanel agentId={agent.id} />
      </Section>
      <QueryState
        errorLabel={t('activity.helpersUnavailable')}
        loadingLabel={t('activity.loadingHelpers')}
        query={helpers}
      >
        {() => helpers.data?.length ? (
          <Section title={t('activity.helpersStarted')}>
            <SubAgentTree
              onSelect={(childId) => void navigate(`/admin/agents/${childId}`)}
              subAgents={helpers.data}
            />
          </Section>
        ) : null}
      </QueryState>
      <LazyFold summary={t('activity.toolLog')} testId="agent-tool-log">
        <ToolLog agentId={agent.id} />
      </LazyFold>
      <LazyFold summary={t('activity.messageDetails')} testId="agent-message-details">
        <MessageDetails agentId={agent.id} />
      </LazyFold>
    </PageBody>
  )
}
