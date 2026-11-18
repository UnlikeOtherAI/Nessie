import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'

import type { SupervisedConversation } from '@nessie/schemas'

import {
  useSupervisedConversationMessages,
  useSupervisedConversations,
  useSupervisedMemories,
} from '../../../facades/supervision/hooks'
import type { AgentRecord } from '../../../lib/api-client'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { AgentAvatar } from '../../shared/AgentAvatar'
import type { AgentIdentity } from '../../shared/agent-identity'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { shownAgentName, useFamilyAssistantName } from '../../shared/assistant-name'
import { ChannelMessageFeed } from '../channels/ChannelMessageFeed'
import { buildFeedItems } from '../channels/channel-feed'
import { MessageAttachmentSourceContext, type MessageAttachmentSource } from '../../shared/message-attachment-source'
import { useSupervisionCopy } from './supervision-copy'

/**
 * The supervisors' read of one supervised member
 * (docs/standards/member-supervision.md): the member's conversations with
 * agents on one side, the chosen one on the other, read-only, and what agents
 * remembered about the member. One component, taking the member: the work
 * doorway (Admin › People) opens it in a dialog, and the family's Parents
 * section can place it on its own page, so nothing here assumes a shell —
 * its words follow the team's interface, its layout follows the width it is
 * given. It writes nothing: the feed is the chat feed in its read-only mode.
 */

export type SupervisedMember = { userId: string; name: string }

/** What the reader has open: a conversation, what agents remembered, or nothing (the list alone). */
export type SupervisedReaderSelection = { kind: 'conversation'; threadId: string } | { kind: 'memories' } | null
type Selection = SupervisedReaderSelection

const noAction = () => undefined
const plainText = (text: string) => text
const noAgents = new Map<string, AgentRecord>()

const dateLabel = (iso: string, language: string): string =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

const supervisionPath = (userId: string, threadId: string): string =>
  `/api/people/${encodeURIComponent(userId)}/supervision/conversations/${encodeURIComponent(threadId)}`

/** The conversation's files, through the supervisors' own routes: the ordinary check is never widened. */
const attachmentSourceOf = (userId: string, threadId: string): MessageAttachmentSource => ({
  listPath: (messageId) => `${supervisionPath(userId, threadId)}/messages/${encodeURIComponent(messageId)}/attachments`,
  filePath: (attachmentId) => `${supervisionPath(userId, threadId)}/attachments/${encodeURIComponent(attachmentId)}`,
  thumbnailPath: (attachmentId) =>
    `${supervisionPath(userId, threadId)}/attachments/${encodeURIComponent(attachmentId)}/thumbnail`,
})

const ConversationFeed = ({ member, conversation }: {
  member: SupervisedMember
  conversation: SupervisedConversation
}) => {
  const { copy, language } = useSupervisionCopy()
  const { token, me } = useAuthSession()
  const query = useSupervisedConversationMessages(member.userId, conversation.threadId)
  const assistantName = useFamilyAssistantName()
  const identities = useMemo(() => new Map<string, AgentIdentity>(conversation.agents.map((agent) =>
    [agent.id, { id: agent.id, name: shownAgentName(agent, assistantName) }])), [assistantName, conversation.agents])
  const feedItems = useMemo(() => buildFeedItems(query.messages, language), [query.messages, language])
  const attachments = useMemo(() => attachmentSourceOf(member.userId, conversation.threadId),
    [member.userId, conversation.threadId])
  return (
    <MessageAttachmentSourceContext.Provider value={attachments}>
    <QueryState
      emptyLabel={copy('reader.noMessages')}
      errorLabel={copy('reader.loadFailed')}
      isEmpty={query.isSuccess && query.messages.length === 0}
      loadingLabel={copy('reader.loading')}
      loadingVariant="feed"
      query={query}
    >
      {() => (
        <>
          {query.hasNextPage ? (
            <div className="flex justify-center py-2">
              <button className="admin-button admin-button-secondary" disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()} type="button">
                {copy('reader.earlier')}
              </button>
            </div>
          ) : null}
          <ChannelMessageFeed follow={false} scopeKey={conversation.threadId}
            readOnly authorIdentities={identities}
            channelId={null}
            agentById={noAgents} agentMap={noAgents}
            editingContent="" editingMessageId={null}
            feedItems={feedItems}
            isPersonalAssistantConversation={false}
            meAvatar={{}} meDisplayName={me?.user.displayName ?? ''} meUserId={me?.user.id ?? ''}
            optimisticMessages={[]} pendingMessages={[]}
            renderContent={plainText} token={token} updatePending={false}
            onAddReaction={noAction} onCancelEdit={noAction} onChangeEditingContent={noAction}
            onConfirmDelete={noAction} onStartEdit={noAction} onSubmitEdit={noAction}
          />
        </>
      )}
    </QueryState>
    </MessageAttachmentSourceContext.Provider>
  )
}

const Memories = ({ member }: { member: SupervisedMember }) => {
  const { copy, language } = useSupervisionCopy()
  const query = useSupervisedMemories(member.userId)
  const items = query.data?.items ?? []
  return (
    <QueryState
      emptyLabel={copy('reader.memoriesEmpty', { name: member.name })}
      errorLabel={copy('reader.loadFailed')}
      isEmpty={query.isSuccess && items.length === 0}
      loadingLabel={copy('reader.loading')}
      query={query}
    >
      {() => (
        <>
          {query.data?.memoryService === 'unavailable' ? (
            <p className="px-4 pt-2 text-xs text-[color:var(--tx3)]" data-testid="supervised-memories-service">
              {copy('reader.memoryServiceUnavailable')}
            </p>
          ) : null}
          <ul className="divide-y divide-[color:var(--sep)] px-4" data-testid="supervised-memories">
            {items.map((memory) => (
              <li className="py-3" key={memory.id}>
                <p className="whitespace-pre-wrap text-sm text-[color:var(--tx)]">{memory.text}</p>
                <p className="mt-1 text-xs text-[color:var(--tx3)]">
                  {[memory.agent?.name, memory.createdAt ? dateLabel(memory.createdAt, language) : null]
                    .filter(Boolean).join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </QueryState>
  )
}

export const SupervisedConversationsReader = ({
  member, initialThreadId = null, alertSettingsPath, selection: shownSelection, onSelectionChange,
}: {
  member: SupervisedMember
  /** Open at this conversation: what an alert about it leads to. */
  initialThreadId?: string | null
  /** Where the reader chooses which alerts they get, when the surface has such a place. */
  alertSettingsPath?: string
  /**
   * What is open, when the surface keeps it in its address (the family's
   * Parents section: a conversation is a route of its own on a phone). With
   * it, the reader never holds the choice itself and asks for every change.
   */
  selection?: SupervisedReaderSelection
  onSelectionChange?: (selection: SupervisedReaderSelection) => void
}) => {
  const { copy, language, ready } = useSupervisionCopy()
  const assistantName = useFamilyAssistantName()
  const { token } = useAuthSession()
  const conversations = useSupervisedConversations(member.userId)
  const [ownSelection, setOwnSelection] = useState<Selection>(
    initialThreadId ? { kind: 'conversation', threadId: initialThreadId } : null)
  const controlled = onSelectionChange !== undefined
  const selection = controlled ? shownSelection ?? null : ownSelection
  const setSelection = controlled ? onSelectionChange : setOwnSelection
  const items = conversations.data?.items ?? []
  const chosen = selection?.kind === 'conversation'
    ? items.find((item) => item.threadId === selection.threadId) ?? null
    : null
  const open = selection !== null

  const agentNames = (item: SupervisedConversation): string =>
    item.agents.map((agent) => shownAgentName(agent, assistantName)).join(', ')
  const titleOf = (item: SupervisedConversation): string =>
    item.title ?? (item.kind === 'group' ? item.roomLabel : agentNames(item))
  const subtitleOf = (item: SupervisedConversation): string => [
    item.kind === 'group'
      ? copy('reader.group', { agents: agentNames(item) })
      : copy('reader.withAgents', { agents: agentNames(item) }),
    dateLabel(item.lastMessageAt, language),
  ].join(' · ')

  if (!ready) return null
  return (
    <div className="flex h-full min-h-0 flex-col gap-3" data-testid="supervised-reader">
      <Notice data-testid="supervised-reader-read-only" tone="info">
        {copy('reader.readOnly', { name: member.name })}
        {alertSettingsPath ? (
          <>
            {' '}
            <Link className="underline" data-testid="supervised-reader-alert-settings" to={alertSettingsPath}>
              {copy('reader.alertSettings')}
            </Link>
          </>
        ) : null}
      </Notice>
      <div className="flex min-h-0 flex-1 gap-4">
        <nav aria-label={copy('reader.conversations')}
          className={`${open ? 'hidden md:flex' : 'flex'} min-h-0 w-full shrink-0 flex-col gap-2 md:w-72`}>
          <QueryState
            className="py-2"
            emptyLabel={copy('reader.empty', { name: member.name })}
            errorLabel={copy('reader.loadFailed')}
            isEmpty={conversations.isSuccess && items.length === 0}
            loadingLabel={copy('reader.loading')}
            query={conversations}
          >
            {() => (
              <div className="min-h-0 overflow-y-auto">
                <RowList label={copy('reader.conversations')}>
                  {items.map((item) => (
                    <Row
                      key={item.threadId}
                      leading={item.agents[0]
                        ? <AgentAvatar agent={{ id: item.agents[0].id, name: shownAgentName(item.agents[0], assistantName) }} size="sm"
                          token={token} />
                        : null}
                      onClick={() => setSelection({ kind: 'conversation', threadId: item.threadId })}
                      selected={chosen?.threadId === item.threadId}
                      subtitle={subtitleOf(item)}
                      title={titleOf(item)}
                      // A reply here could not be checked for something a
                      // supervisor should know: the reader reads it themself.
                      trailing={item.unchecked ? (
                        <span title={copy('reader.uncheckedHint')}>
                          <Pill data-testid="supervised-unchecked" size="sm" tone="warning">
                            {copy('reader.unchecked')}
                          </Pill>
                        </span>
                      ) : undefined}
                    />
                  ))}
                </RowList>
                {conversations.data?.truncated ? (
                  <p className="px-1 pt-2 text-xs text-[color:var(--tx3)]">{copy('reader.truncated')}</p>
                ) : null}
              </div>
            )}
          </QueryState>
          <RowList>
            <Row
              onClick={() => setSelection({ kind: 'memories' })}
              selected={selection?.kind === 'memories'}
              subtitle={copy('reader.memoriesHint', { name: member.name })}
              title={copy('reader.memories')}
            />
          </RowList>
        </nav>
        <section
          aria-label={chosen ? titleOf(chosen) : copy('reader.memories')}
          className={`${open ? 'flex' : 'hidden md:flex'} min-h-0 min-w-0 flex-1 flex-col rounded-lg border border-[color:var(--bd)]`}
          data-testid="supervised-reader-detail"
        >
          {open ? (
            // A phone has room for Back and the read-only mark on one row and the
            // title on the next; a desk has the list beside it, so no Back.
            <div className="flex flex-wrap items-center gap-2 border-b border-[color:var(--bd)] px-3 py-2">
              {/* A surface that keeps the choice in its address has its own Back. */}
              {controlled ? null : (
                <div className="md:hidden">
                  <button className="admin-button admin-button-secondary" onClick={() => setSelection(null)}
                    type="button">
                    {copy('reader.back')}
                  </button>
                </div>
              )}
              <span className="order-last w-full min-w-0 truncate text-sm font-medium text-[color:var(--tx)]
                md:order-none md:w-auto md:flex-1">
                {chosen ? titleOf(chosen) : copy('reader.memories')}
              </span>
              <span className="ml-auto shrink-0 rounded-full border border-[color:var(--bd)] px-2 py-0.5 text-xs
                text-[color:var(--tx2)]">
                {copy('reader.readOnlyBadge')}
              </span>
            </div>
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto py-2">
            {chosen ? <ConversationFeed conversation={chosen} member={member} />
              : selection?.kind === 'memories' ? <Memories member={member} />
              : <p className="px-4 py-6 text-sm text-[color:var(--tx2)]">{copy('reader.choose')}</p>}
          </div>
        </section>
      </div>
    </div>
  )
}
