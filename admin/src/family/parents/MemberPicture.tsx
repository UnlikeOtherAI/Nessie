import { FamDisc } from '@nessie/family-ui'

import { familyPerson } from '../shell'
import type { FamilyMember } from './useFamilyMembers'

/** A member's picture, or their letter in their colour. */
export const MemberPicture = ({ member }: { member: FamilyMember }) => (
  <FamDisc person={familyPerson({
    avatarUrl: member.avatarUrl ?? undefined,
    colour: member.colour,
    displayName: member.name,
    uoaSub: member.uoaSub ?? undefined,
    userId: member.userId ?? undefined,
  })} size="large" />
)
