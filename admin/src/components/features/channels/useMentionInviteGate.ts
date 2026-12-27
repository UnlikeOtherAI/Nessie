import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAddChannelMember, useChannelMentionAudienceCheck } from '../../../facades/channels/hooks'
import { useUsers } from '../../../facades/users/hooks'
import type { ChannelRecord, UserRecord } from '../../../lib/api-client'
import { userDisplayLabel } from '../../../lib/user-display-label'
import type { collectMentionRanges } from '../../../lib/markdown-editor'
import { channelMayAskToInvite, mentionedPeople, type MentionChoice, type MentionDelivery } from './mention-invite'

export class MentionAudienceError extends Error {}

export type MentionInvitePrompt = {
  announcement?: boolean
  canInvite: boolean
  channelLabel: string
  outsiders: UserRecord[]
  surfaceId: string
}
export type MentionInviteController = {
  prompt: MentionInvitePrompt | null
  pending: boolean
  error: string | null
  onChoose: (choice: MentionChoice) => void
  onCancel: () => void
  onStopRetryingDirect?: () => void
}

export const NO_MENTION_INVITE: MentionInviteController = {
  prompt: null, pending: false, error: null, onChoose: () => {}, onCancel: () => {},
}

type Held = MentionInvitePrompt & {
  scope: symbol
  ids: string[]
  remainingInvites: Set<string>
  send: (audience: MentionDelivery) => Promise<void>
}

export const useMentionInviteGate = (input: {
  announcement: boolean
  activeChannel: ChannelRecord | null
  currentUserId: string | undefined
  draftKey: string | null
  threadId: string | undefined
}) => {
  const { activeChannel, currentUserId } = input
  const { t, i18n } = useTranslation('channels')
  const directory = useUsers()
  const checkAudience = useChannelMentionAudienceCheck()
  const addMember = useAddChannelMember()
  // Coming back to the same thread must not re-authorize a check from the last visit.
  const key = JSON.stringify([currentUserId, activeChannel?.id, input.threadId, input.draftKey])
  const scope = useMemo(() => Symbol(key), [key])
  const active = useRef<symbol | null>(scope)
  const [held, setHeld] = useState<Held | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lock = useRef(false)
  useLayoutEffect(() => {
    active.current = scope
    lock.current = false
    setBusy(false)
    setHeld(null)
    setError(null)
    return () => { active.current = null }
  }, [scope])

  const check = useCallback(async (text: string, ranges: ReturnType<typeof collectMentionRanges>,
    send: (audience?: MentionDelivery) => Promise<void>) => {
    if (!activeChannel || !text.includes('@')) return send()
    if (!channelMayAskToInvite(activeChannel) && !ranges.some(range => range.type !== 'channel')) return send()
    if (lock.current || held) return
    lock.current = true
    setBusy(true)
    try {
      const users = directory.data ?? (await directory.refetch({ throwOnError: true })).data
      if (active.current !== scope) return
      if (!users) throw new MentionAudienceError(t('child.mentionInvite.checkError'))
      const people = mentionedPeople(text, ranges, users)
      if (people.ambiguous) throw new MentionAudienceError(t('child.mentionInvite.ambiguous'))
      const ids = people.ids.filter(id => id !== currentUserId)
      // A DM cannot invite outsiders. It still needs an explicit list (even empty) so a picked
      // agent or a namesake does not turn into a different person's notification.
      if (!channelMayAskToInvite(activeChannel)) return await send({ channelMentionUserIds: ids })
      const audience = ids.length ? await checkAudience(activeChannel.id, ids) : null
      if (active.current !== scope) return
      if (audience?.unavailable) throw new MentionAudienceError(t('child.mentionInvite.unavailable'))
      if (!audience?.outsiderUserIds.length) return await send({ channelMentionUserIds: ids })
      const outsiderIds = new Set(audience.outsiderUserIds)
      const outsiders = users.filter(user => outsiderIds.has(user.id))
      if (outsiders.length !== outsiderIds.size) throw new MentionAudienceError(t('child.mentionInvite.checkError'))
      setError(null)
      setHeld({ scope, ids, send, outsiders, remainingInvites: outsiderIds, announcement: input.announcement,
        surfaceId: 'mention-audience/' + input.threadId + '/' + input.draftKey,
        canInvite: audience.viewerCanAddMembers, channelLabel: activeChannel.label })
    } catch (cause) {
      if (active.current === scope) throw cause
    } finally {
      if (active.current === scope) {
        setBusy(false)
        lock.current = false
      }
    }
  }, [activeChannel, checkAudience, currentUserId, directory, held, input.announcement, input.draftKey,
    input.threadId, scope, t])

  const onChoose = async (choice: MentionChoice) => {
    if (!held || active.current !== held.scope || !activeChannel || lock.current) return
    if (choice === 'invite' && !held.canInvite) return
    lock.current = true
    setBusy(true)
    setError(null)
    const outsiders = held.outsiders.map(person => person.id)
    try {
      if (choice === 'invite') {
        for (const userId of held.remainingInvites) {
          if (active.current !== held.scope) return
          try {
            await addMember.mutateAsync({ channelId: activeChannel.id, userId })
            held.remainingInvites.delete(userId)
          } catch {
            if (active.current !== held.scope) return
            const names = held.outsiders.filter(p => held.remainingInvites.has(p.id))
              .map(p => userDisplayLabel(p.displayName))
            setHeld({ ...held, outsiders: held.outsiders.filter(p => held.remainingInvites.has(p.id)) })
            setError(t('child.mentionInvite.addFailed', { names: new Intl.ListFormat(i18n.language).format(names) }))
            return
          }
        }
      }
      if (active.current !== held.scope) return
      setHeld(null)
      await held.send({ channelMentionUserIds: choice === 'invite' ? held.ids : held.ids.filter(id => !outsiders.includes(id)),
        ...(choice === 'direct' ? { directUserIds: outsiders } : {}) })
    } finally {
      if (active.current === held.scope) {
        lock.current = false
        setBusy(false)
      }
    }
  }

  const controller: MentionInviteController = {
    error, pending: busy, prompt: held?.scope === scope ? held : null, onChoose,
    onCancel: () => { if (!lock.current) { setHeld(null); setError(null) } },
  }
  return { check, controller }
}
