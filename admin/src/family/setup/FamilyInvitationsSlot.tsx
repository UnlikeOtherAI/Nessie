import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AddChildDialog } from '../parents/AddChildDialog'
import { InviteGrownUpDialog } from '../parents/InviteGrownUpDialog'
import { grownUpSeats, invitationPending, invitationRole } from '../parents/invitations'
import { MemberPicture } from '../parents/MemberPicture'
import { useFamilyMembers } from '../parents/useFamilyMembers'
import { FamilyButton, FamilyCard } from '../shell'
import '../parents/family-parents.css'

/**
 * Who is in the family so far and the two ways to add somebody, on Setup's
 * Add your family step. The forms, the people and the invitations are the
 * Parents section's own (`InviteGrownUpDialog`, `AddChildDialog`,
 * `useFamilyMembers`): this places them and builds none. The first grown-up a
 * new family invites is usually the other parent, so that form opens on
 * "A parent". Sending, withdrawing and removing stay on Parents › People.
 */
export const FamilyInvitationsSlot = () => {
  const { t } = useTranslation('family-setup')
  const { t: parents } = useTranslation('family-parents')
  const family = useFamilyMembers({ invitations: true })
  const [dialog, setDialog] = useState<'grown-up' | 'child' | null>(null)
  const waiting = family.invitations.filter(invitationPending)
  const seats = grownUpSeats(family.members, waiting)
  return (
    <FamilyCard className="fsetup-invitations" title={t('people.slotTitle')}>
      <ul className="fpar-rows" data-testid="family-setup-people">
        {family.members.map((member) => (
          <li className="fpar-row" data-testid="family-setup-person" key={member.key}>
            <MemberPicture member={member} size={40} />
            <div className="fpar-row-text">
              <b>{member.self ? parents('people.you', { name: member.name }) : member.name}</b>
              <small>{t(`people.roles.${member.role}`)}</small>
            </div>
          </li>
        ))}
        {waiting.map((invitation) => (
          <li className="fpar-row" data-testid="family-setup-invitation" key={invitation.inviteId}>
            <div className="fpar-row-text">
              <b>{invitation.name ?? invitation.email ?? parents('people.someone')}</b>
              <small>{parents(`people.invitedAs.${invitationRole(invitation)}`)}</small>
            </div>
          </li>
        ))}
      </ul>
      <div className="fsetup-invite">
        <FamilyButton data-testid="family-setup-invite-grown-up" onClick={() => setDialog('grown-up')}>
          {parents('people.inviteGrownUp')}
        </FamilyButton>
        <FamilyButton data-testid="family-setup-add-child" onClick={() => setDialog('child')} tone="quiet">
          {parents('people.addChild')}
        </FamilyButton>
      </div>
      <InviteGrownUpDialog adults={seats.joined + seats.invited} initialRole="parent"
        onClose={() => setDialog(null)} open={dialog === 'grown-up'} />
      <AddChildDialog onClose={() => setDialog(null)} open={dialog === 'child'} />
    </FamilyCard>
  )
}
