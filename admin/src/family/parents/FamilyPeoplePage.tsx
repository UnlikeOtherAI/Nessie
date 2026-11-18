import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isAdminRole, type TeamInvitationRecord } from '@nessie/schemas'

import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { FormError } from '../../components/shared/FormActions'
import { QueryState } from '../../components/shared/QueryState'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useSetUserDeactivated } from '../../facades/users/hooks'
import { useMemberInvitationAction, useRemoveTeamMember } from '../../facades/users/member-roster'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyButton, FamilyCard, FamilyPage } from '../shell'
import { AddChildDialog } from './AddChildDialog'
import { InviteGrownUpDialog } from './InviteGrownUpDialog'
import { useAgeBandLabel } from './age-band'
import { MemberPicture } from './MemberPicture'
import { INCLUDED_GROWN_UPS } from './SeatNotice'
import { useFamilyMembers, type FamilyMember, type FamilyRole } from './useFamilyMembers'
import './family-parents.css'

const GROUPS: FamilyRole[] = ['parent', 'grown-up', 'child']

/** Who an invitation will make: a child when it was sent supervised, a parent when it asks for an admin. */
const invitationRole = (invitation: TeamInvitationRecord): FamilyRole =>
  invitation.supervision ? 'child' : isAdminRole(invitation.teamRole) ? 'parent' : 'grown-up'

const pending = (invitation: TeamInvitationRecord): boolean => (invitation.status ?? 'pending') === 'pending'

/**
 * Parents › People (`mockups/i-people.html`): everyone in the family as a
 * parent, another grown-up or a child, the invitations waiting, and the
 * doorways to invite a grown-up and add a child. Who is in the family and its
 * invitations are UnlikeOtherAI's, read and changed exactly as Admin › People
 * does; Nessie keeps no copy.
 */
export const FamilyPeoplePage = () => {
  const { t, i18n } = useTranslation('family-parents')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId
  const family = useFamilyMembers({ invitations: true })
  const ageLabel = useAgeBandLabel()
  const [dialog, setDialog] = useState<'grown-up' | 'child' | null>(null)
  const [removing, setRemoving] = useState<FamilyMember | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const removeMember = useRemoveTeamMember(teamId)
  const deactivate = useSetUserDeactivated()
  const invitationAction = useMemberInvitationAction('team', teamId)
  const waiting = family.invitations.filter(pending)
  const adults = family.members.filter((member) => member.role !== 'child').length
  const waitingAdults = waiting.filter((invitation) => invitationRole(invitation) !== 'child').length
  const extra = Math.max(0, adults - INCLUDED_GROWN_UPS)
  const extraLater = Math.max(0, adults + waitingAdults - INCLUDED_GROWN_UPS) - extra
  const provider = family.source === 'provider'

  const remove = async () => {
    if (!removing) return
    setActionError(null)
    try {
      if (removing.uoaSub) await removeMember.mutateAsync({ uoaSub: removing.uoaSub })
      // An install with no sign-in provider takes somebody out by switching them off.
      else if (removing.userId) await deactivate.mutateAsync({ userId: removing.userId, deactivated: true })
      setRemoving(null)
    } catch (error) {
      setRemoving(null)
      setActionError(formErrorMessage(error, t('people.removeFailed', { name: removing.name })))
    }
  }

  const act = (action: 'resend' | 'revoke', invitation: TeamInvitationRecord) => {
    setActionError(null)
    invitationAction.mutateAsync({ action, inviteId: invitation.inviteId }).catch((error: unknown) =>
      setActionError(formErrorMessage(error, t(`people.${action}Failed`))))
  }

  return (
    <FamilyPage
      actions={[
        { collapse: 'never', icon: 'plus', id: 'fpar-invite-grown-up', label: t('people.inviteGrownUp'),
          onSelect: () => setDialog('grown-up'), primary: true, priority: 0 },
        { id: 'fpar-add-child', label: t('people.addChild'), onSelect: () => setDialog('child'), priority: 1 },
      ]}
      subtitle={t('people.subtitle')}
      title={t('people.title')}
    >
      <QueryState errorLabel={t('error')} loadingLabel={t('loading')} loadingVariant="list" query={family.query}>
        {() => (
          <div className="fpar-stack" data-testid="fpar-people">
            <FormError>{actionError}</FormError>
            {GROUPS.map((group) => {
              const members = family.members.filter((member) => member.role === group)
              return (
                <FamilyCard key={group} title={t(`people.groups.${group}`)}>
                  {members.length === 0 ? <p className="fpar-muted">{t(`people.none.${group}`)}</p> : (
                    <ul className="fpar-rows">
                      {members.map((member) => (
                        <li className="fpar-row" data-testid={`fpar-member-${group}`} key={member.key}>
                          <MemberPicture member={member} size={44} />
                          <div className="fpar-row-text">
                            <b>{member.self ? t('people.you', { name: member.name }) : member.name}</b>
                            <small>{group === 'child'
                              ? member.ageBand ? t('people.age', { band: ageLabel(member.ageBand) }) : t('people.ageUnknown')
                              : member.email ?? ''}</small>
                          </div>
                          {group !== 'child' && family.members.filter((other) => other.role !== 'child')
                            .indexOf(member) >= INCLUDED_GROWN_UPS ? (
                            <span className="fpar-tag" data-testid="fpar-paid-seat">{t('people.paidSeat')}</span>
                          ) : null}
                          {!member.self ? (
                            <FamilyButton className="fpar-row-action" onClick={() => setRemoving(member)} tone="quiet">
                              {t('people.remove')}
                            </FamilyButton>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </FamilyCard>
              )
            })}
            {provider ? (
              <FamilyCard title={t('people.waiting')}>
                {waiting.length === 0 ? <p className="fpar-muted">{t('people.noneWaiting')}</p> : (
                  <ul className="fpar-rows">
                    {waiting.map((invitation) => (
                      <li className="fpar-row" data-testid="fpar-invitation" key={invitation.inviteId}>
                        <div className="fpar-row-text">
                          <b>{invitation.name ?? invitation.email ?? t('people.someone')}</b>
                          <small>{t(`people.invitedAs.${invitationRole(invitation)}`)}
                            {invitation.lastSentAt ? ` · ${t('people.sent', {
                              date: new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium' })
                                .format(new Date(invitation.lastSentAt)),
                            })}` : ''}</small>
                        </div>
                        <FamilyButton className="fpar-row-action" disabled={invitationAction.isPending}
                          onClick={() => act('resend', invitation)} tone="quiet">{t('people.resend')}</FamilyButton>
                        <FamilyButton className="fpar-row-action" disabled={invitationAction.isPending}
                          onClick={() => act('revoke', invitation)} tone="quiet">{t('people.revoke')}</FamilyButton>
                      </li>
                    ))}
                  </ul>
                )}
              </FamilyCard>
            ) : null}
            <p className="fpar-note" data-testid="fpar-seat-summary">
              {[t('people.plan'),
                extra > 0 ? t('people.extra', { count: extra }) : null,
                extraLater > 0 ? t('people.extraLater', { count: extraLater }) : null].filter(Boolean).join(' ')}
            </p>
          </div>
        )}
      </QueryState>
      <InviteGrownUpDialog adults={adults + waitingAdults} onClose={() => setDialog(null)} open={dialog === 'grown-up'} />
      <AddChildDialog onClose={() => setDialog(null)} open={dialog === 'child'} />
      <ConfirmDialog
        body={t('people.removeBody', { name: removing?.name ?? '' })}
        confirmLabel={t('people.removeConfirm')}
        destructive
        onCancel={() => setRemoving(null)}
        onConfirm={() => void remove()}
        open={removing !== null}
        pending={removeMember.isPending || deactivate.isPending}
        title={t('people.removeTitle', { name: removing?.name ?? '' })}
      />
    </FamilyPage>
  )
}
