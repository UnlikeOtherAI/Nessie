import { UserAvatar } from '../../components/shared/UserAvatar'
import { useMyAvatarRevision } from '../../facades/auth/hooks'
import { userDisplayLabel } from '../../lib/user-display-label'
import { useAuthSession } from '../../providers/AuthSessionProvider'

/** The signed-in person's own picture, drawn by the shared avatar. */
export const FamilyPicture = ({ size }: { size: number }) => {
  const { me, token } = useAuthSession()
  const revision = useMyAvatarRevision()
  if (!me) return null
  return (
    <UserAvatar
      avatarAttachmentId={me.user.avatarAttachmentId ?? undefined}
      avatarUrl={me.user.avatarUrl ?? undefined}
      displayName={userDisplayLabel(me.user.displayName)}
      revision={revision}
      size={size}
      token={token}
      userId={me.user.id}
    />
  )
}
