import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AgentAvatar } from '../../components/shared/AgentAvatar'
import { useThreadMessages } from '../../facades/threads/hooks'
import type { AgentRecord } from '../../lib/api-client'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import type { FamilyChat } from '../chat/chat-list'
import { familyConversationPath } from '../helpers/useHelperChat'
import { HomeCard } from './HomeCard'
import { helperRepliesToShow, newestHelperReply, recentEnough, type HelperReply } from './home-model'

type ProbeState = { reply: HelperReply | null; failed: boolean; settled: boolean }

/**
 * Reads one chat's newest page (the same read the chat and its row in Chat
 * share, so opening it paints at once) and says what the helper last said.
 */
const ReplyProbe = ({ chat, helperIds, now, onState }: {
  chat: FamilyChat
  helperIds: ReadonlySet<string>
  now: Date
  onState: (channelId: string, state: ProbeState) => void
}) => {
  const messages = useThreadMessages(chat.channel.defaultThreadId)
  const reply = useMemo(() => newestHelperReply({
    channelId: chat.channel.id, helperIds, messages: messages.data, now,
  }), [chat.channel.id, helperIds, messages.data, now])
  const settled = !messages.isPending
  const failed = messages.isError && messages.data.length === 0
  useEffect(() => onState(chat.channel.id, { failed, reply, settled }),
    // The reply is compared by its message, so a new page of the same answer does not report again.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reply` is named by `reply?.messageId`
    [chat.channel.id, failed, onState, reply?.messageId, settled])
  return null
}

/**
 * From your helpers: the newest reply from each chat this person has with a
 * helper the family hired, from the last seven days, newest first, at most
 * three, each opening its chat. Nessie's own chat is not here: Ask is above.
 * A parent in a family with no helpers is offered the Helpers shelf; with
 * helpers but nothing said in a week, the card is not shown.
 */
export const HelperRepliesCard = ({ chats, helpers, now, parent }: {
  chats: readonly FamilyChat[]
  helpers: readonly AgentRecord[]
  now: Date
  parent: boolean
}) => {
  const { t } = useTranslation('family-home')
  const { token } = useAuthSession()
  const openRoute = useOpenRoute()
  const helperIds = useMemo(() => new Set(helpers.map((agent) => agent.id)), [helpers])
  const candidates = useMemo(() => chats.filter((chat) => !chat.personalAssistant
    && chat.helpers.some((agent) => helperIds.has(agent.id))
    && recentEnough(chat.lastActivityAt, now)), [chats, helperIds, now])
  const [states, setStates] = useState<ReadonlyMap<string, ProbeState>>(() => new Map())
  const [attempt, setAttempt] = useState(0)
  const onState = useCallback((channelId: string, state: ProbeState) => setStates((current) => {
    const before = current.get(channelId)
    if (before && before.settled === state.settled && before.failed === state.failed
      && before.reply?.messageId === state.reply?.messageId) return current
    return new Map(current).set(channelId, state)
  }), [])

  const probes = candidates.map((chat) => (
    <ReplyProbe chat={chat} helperIds={helperIds} key={`${chat.channel.id}:${attempt}`} now={now} onState={onState} />
  ))
  if (helpers.length === 0) {
    if (!parent) return null
    return (
      <HomeCard testId="fhome-helpers" title={t('helpers.title')}>
        <button className="fhome-line-button" data-testid="fhome-helpers-add" onClick={() => void openRoute('/family/helpers?tab=add')}
          type="button">
          {t('helpers.none')}
        </button>
      </HomeCard>
    )
  }
  const read = candidates.map((chat) => states.get(chat.channel.id))
  const settled = read.every((state) => state?.settled)
  const replies = helperRepliesToShow(read.map((state) => state?.reply ?? null))
  const failed = read.some((state) => state?.failed)
  if (settled && replies.length === 0 && !failed) return <>{probes}</>
  return (
    <>
      {probes}
      <HomeCard failed={failed && replies.length === 0} loading={!settled && replies.length === 0}
        onRetry={() => { setStates(new Map()); setAttempt((value) => value + 1) }} testId="fhome-helpers" title={t('helpers.title')}>
        <ul className="fhome-rows">
          {replies.map((reply) => {
            const agent = helpers.find((candidate) => candidate.id === reply.agentId)
            if (!agent) return null
            return (
              <li key={reply.channelId}>
                <button className="fhome-row" data-testid="fhome-helper-reply"
                  onClick={() => void openRoute(familyConversationPath(reply.channelId))} type="button">
                  <AgentAvatar agent={agent} size={40} token={token} />
                  <span className="fhome-row-text">
                    <b>{agent.name}</b>
                    <small>{reply.text}</small>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </HomeCard>
    </>
  )
}
