import { FamDisc } from '@nessie/family-ui'
import type { ComponentProps } from 'react'

import { useMyAvatarRevision } from '../../facades/auth/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { familyPerson } from './people'
import { useFamilyColours } from './useFamilyColours'

/** The signed-in person's own picture, or their letter in their colour. */
export const FamilyPicture = ({ size }: { size: ComponentProps<typeof FamDisc>['size'] }) => {
  const { me } = useAuthSession()
  const revision = useMyAvatarRevision()
  const colours = useFamilyColours()
  if (!me) return null
  return (
    <FamDisc person={familyPerson({
      avatarAttachmentId: me.user.avatarAttachmentId ?? undefined,
      avatarUrl: me.user.avatarUrl ?? undefined,
      colour: colours.get(me.user.id) ?? 'family',
      displayName: me.user.displayName,
      revision,
      userId: me.user.id,
    })} size={size} />
  )
}
