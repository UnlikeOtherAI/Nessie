import { userDisplayLabel } from '../../../lib/user-display-label'
import { useRef } from 'react'
import { ChevronDown, Lock, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { UserAvatar } from '../../shared/UserAvatar'
import { sortByPresence } from '../../../lib/presence-order'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { usePresenceLookup } from '../../../providers/PresenceProvider'
import { useCommsAssignees, useCommsMutation, type CommsDetail } from '../../../facades/comms/hooks'
import { agentLineOffersTakeOver } from './CommsAgentLine'

type Conversation = CommsDetail['conversation']

/**
 * Who holds the conversation, and the one place to change it
 * (docs/plans/2026-09-28-comms/inbox.md §3). Assign to me comes first for a
 * person who may claim, the eligible people follow for a manager — online
 * first, each with their presence mark, so the conversation goes to someone
 * who can answer now — and Unassigned is last. Someone who can do neither reads the holder as text.
 * While an agent answers, claiming is the agent line's Take over, which says
 * that it pauses the agent; the menu does not offer it again as Assign to me.
 */
export const CommsAssigneePicker = ({ conversation, onError }: {
  conversation: Conversation
  /** The header's alert line: a message, or '' to clear it. */
  onError: (message: string) => void
}) => {
  const { t } = useTranslation('comms')
  const { me, token } = useAuthSession()
  const menu = useContextMenu()
  const button = useRef<HTMLButtonElement | null>(null)
  const mutation = useCommsMutation(conversation.id)
  const { canAssign, canClaim } = conversation.permissions
  const assignees = useCommsAssignees(conversation.id, canAssign)
  const presenceOf = usePresenceLookup()
  const myId = me?.user.id ?? null
  const holder = conversation.assignedUserId
  // Claiming takes only an unassigned conversation; a manager may also take
  // one over from a colleague, which is an assignment.
  const canTakeIt = Boolean(myId) && holder !== myId && canClaim && (holder === null || canAssign)
    && !agentLineOffersTakeOver(conversation)
  const onAction = (action: () => Promise<unknown>) => {
    onError('')
    action().catch(() => onError(t('reader.actionError')))
  }
  const avatar = (userId: string, name: string, size: number, ringColor?: string) =>
    <UserAvatar displayName={name} ringColor={ringColor} showPresence size={size} token={token} userId={userId} />
  const assign = (assignedUserId: string | null) => onAction(() => mutation.update.mutateAsync({
    assignedUserId, expectedRevision: conversation.revision,
  }))
  const items: ContextMenuItem[] = []
  if (canTakeIt && myId) {
    items.push({
      kind: 'item', id: 'me', label: t('reader.assignToMe'), leading: avatar(myId, userDisplayLabel(me?.user.displayName), 20),
      onSelect: () => onAction(() => holder === null
        ? mutation.claim.mutateAsync(conversation.revision)
        : mutation.update.mutateAsync({ assignedUserId: myId, expectedRevision: conversation.revision })),
    })
  }
  if (canAssign) {
    const people = sortByPresence(assignees.data?.assignees ?? [],
      (person) => presenceOf(person.id)?.state ?? 'offline')
    for (const person of people) {
      if (person.id === myId && canTakeIt) continue
      const state = presenceOf(person.id)?.state ?? 'offline'
      items.push({
        kind: 'radio', id: person.id, label: userDisplayLabel(person.displayName), checked: person.id === holder,
        leading: (
          <>
            {avatar(person.id, userDisplayLabel(person.displayName), 20)}
            <span className="sr-only">{t(`dashboard.members.status.${state}`)}</span>
          </>
        ),
        onSelect: () => { if (person.id !== holder) assign(person.id) },
      })
    }
    items.push({
      kind: 'radio', id: 'unassigned', label: t('reader.unassigned'), checked: holder === null,
      onSelect: () => { if (holder !== null) assign(null) },
    })
  }
  const holderName = userDisplayLabel(conversation.assignedUserLabel)
  const face = holder
    ? avatar(holder, holderName, 20, 'var(--main)')
    : <UserRound aria-hidden="true" className="h-4 w-4 shrink-0 text-[color:var(--tx3)]" strokeWidth={1.8} />
  const name = holder ? holderName : t('reader.unassigned')
  const busy = mutation.claim.isPending || mutation.update.isPending
  // A personal channel's conversation belongs to its owner; nobody is assigned to it.
  if (conversation.audience === 'personal') {
    return (
      <span className="comms-compact-button pointer-events-none min-w-0" data-testid="reader-only-you"
        title={t('audience.personalHint')}>
        <Lock aria-hidden="true" className="h-4 w-4 shrink-0 text-[color:var(--tx3)]" strokeWidth={1.8} />
        <span className="comms-assignee-name truncate">{t('audience.onlyYou')}</span>
      </span>
    )
  }
  if (items.length === 0) {
    return (
      <span className="comms-compact-button pointer-events-none min-w-0" title={t('reader.assigneeButton', { name })}>
        {face}
        <span className="comms-assignee-name truncate">{name}</span>
      </span>
    )
  }
  return (
    <>
      <button
        aria-expanded={menu.anchor !== null}
        aria-haspopup="menu"
        aria-label={t('reader.assigneeButton', { name })}
        className="comms-compact-button min-w-0"
        disabled={busy}
        onClick={(event) => menu.openFor(event.currentTarget)}
        ref={button}
        title={t('reader.assigneeButton', { name })}
        type="button"
      >
        {face}
        <span className="comms-assignee-name truncate">{name}</span>
        <ChevronDown aria-hidden="true" className="comms-assignee-chevron h-3.5 w-3.5 shrink-0" strokeWidth={2} />
      </button>
      <ContextMenu
        anchor={menu.anchor}
        items={items}
        label={t('reader.assignee')}
        onClose={menu.close}
        returnFocusRef={button}
      />
    </>
  )
}
