import { UserAvatar } from '../../components/shared/UserAvatar'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import type { FamilyMember } from './useFamilyMembers'

/** A person's picture, drawn by the shared avatar, in a ring of their colour. */
export const MemberPicture = ({ member, size }: { member: FamilyMember; size: number }) => {
  const { token } = useAuthSession()
  return (
    <span className="fpar-picture" data-colour={member.colour}>
      <UserAvatar
        avatarUrl={member.avatarUrl ?? undefined}
        displayName={member.name}
        size={size}
        token={token}
        {...(member.userId ? { userId: member.userId } : member.uoaSub ? { uoaSub: member.uoaSub } : {})}
      />
    </span>
  )
}
