import { RemoveChannelMember } from './RemoveChannelMember'
import { ChannelActionButton } from '../interface/ChannelActionButton'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { useTranslation } from 'react-i18next'
import type { UserRecord } from '../../../lib/api-client'
import { AvatarBadges } from '../AvatarBadges'
import { Pill } from '../../primitives/Pill'
import { UserAvatar } from '../UserAvatar'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Icon } from '../../primitives/icons'
import { actionBtnClass, rowClass } from './styles'

export type MemberUser = Pick<
  UserRecord,
  'id' | 'displayName' | 'email' | 'avatarAttachmentId' | 'avatarUrl'
> & {
  /** A guest from outside the team (docs/standards/project-guests.md), so colleagues know who reads. */
  guest?: boolean
}

type CurrentUserRowProps = {
  canRemove?: boolean
  channelRoster?: boolean
  removeLabel: string
  user: MemberUser
  currentUserId: string
  removePending: boolean
  onRemove: (userId: string) => void
}

/** A user who is already a member of the active channel or project. */
export const CurrentUserRow = ({
  canRemove = true,
  channelRoster = false,
  user,
  currentUserId,
  removeLabel,
  removePending,
  onRemove,
}: CurrentUserRowProps) => {
  const { t } = useTranslation('channels')
  const { token } = useAuthSession()
  return (
  <div className={rowClass}>
    <AvatarBadges ringColor="var(--panel)" size={32} userId={user.id}>
      <UserAvatar
        avatarAttachmentId={user.avatarAttachmentId ?? undefined}
        avatarUrl={user.avatarUrl ?? undefined}
        displayName={userDisplayLabel(user.displayName)}
        size={32}
        token={token}
        userId={user.id}
      />
    </AvatarBadges>
    <div className="min-w-0 flex-1">
      <div className="truncate text-sm font-medium text-[color:var(--tx)]">
        {userDisplayLabel(user.displayName)}
        {user.id === currentUserId && (
          <span className="ml-1.5 text-xs text-[color:var(--tx3)]">({t('members.you')})</span>
        )}
      </div>
      <div className="truncate text-xs text-[color:var(--tx3)]">
        {user.email}
      </div>
    </div>
    {user.guest || !channelRoster ? (
      <Pill radius="chip" size="sm">{user.guest ? t('members.guest') : t('members.user')}</Pill>
    ) : null}
    {canRemove && user.id !== currentUserId && (channelRoster ? (
      <RemoveChannelMember
        name={userDisplayLabel(user.displayName)}
        onRemove={() => onRemove(user.id)}
        pending={removePending}
      />
    ) : (
      <ChannelActionButton nativeLabel={removeLabel} nativeIcon="remove"
        className={`${actionBtnClass} text-[color:var(--tx3)] hover:bg-[color:var(--danger-soft)] hover:text-[color:var(--danger-text)]`}
        disabled={removePending}
        onClick={() => onRemove(user.id)}
        title={removeLabel}
        type="button"
      >
        <Icon className="h-3.5 w-3.5" name="x" size="sm" />
      </ChannelActionButton>
    ))}
  </div>
  )
}

type AvailableUserRowProps = {
  user: MemberUser
  addPending: boolean
  onAdd: (userId: string) => void
}

/** A user who can be added to the active channel or project. */
export const AvailableUserRow = ({
  user,
  addPending,
  onAdd,
}: AvailableUserRowProps) => {
  const { t } = useTranslation('channels')
  const { token } = useAuthSession()
  return (
  <div className={rowClass}>
    <AvatarBadges ringColor="var(--panel)" size={32} userId={user.id}>
      <UserAvatar
        avatarAttachmentId={user.avatarAttachmentId ?? undefined}
        avatarUrl={user.avatarUrl ?? undefined}
        className="opacity-60"
        displayName={userDisplayLabel(user.displayName)}
        size={32}
        token={token}
        userId={user.id}
      />
    </AvatarBadges>
    <div className="min-w-0 flex-1">
      <div className="truncate text-sm text-[color:var(--tx2)]">
        {userDisplayLabel(user.displayName)}
      </div>
      <div className="truncate text-xs text-[color:var(--tx3)]">
        {user.email}
      </div>
    </div>
    {user.guest ? <Pill radius="chip" size="sm">{t('members.guest')}</Pill> : null}
    <ChannelActionButton nativeLabel={t('members.add')} nativeIcon="add"
      className={[
        actionBtnClass,
        'border border-[color:var(--border-strong)] text-[color:var(--tx2)]',
        'hover:border-[color:var(--overlay-strong)] hover:text-[color:var(--tx)]',
      ].join(' ')}
      disabled={addPending}
      onClick={() => onAdd(user.id)}
      type="button"
    >
      {t('members.add')}
    </ChannelActionButton>
  </div>
  )
}
