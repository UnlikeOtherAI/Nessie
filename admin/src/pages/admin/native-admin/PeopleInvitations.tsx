import { SeatNotice } from './SeatNotice'
import { SUPERVISION_AGE_BANDS, type TeamInvitationRecord } from '@nessie/schemas'
import { z } from 'zod'
import { useMemberInvitation } from '../../../components/features/settings/MemberInvitationDialog'
import { useInvitationActions } from '../../../components/features/settings/MemberInvitationDetailsDialog'
import { isSeatBillingError } from '../../../components/features/settings/MemberSeatNotice'
import type { MemberRosterScope } from '../../../facades/users/member-roster'
import { memberDisplayName } from '../../../lib/member-display-name'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { InviteGuest } from './PeopleGuests'

type InvitationProps = {
  frame: AccountFrame; scope: MemberRosterScope; team?: { id: string; name: string }
  close: () => void; guest: boolean; automatic: () => void
}

export function Invitation({ frame, close, guest, scope, team, automatic }: InvitationProps) {
  const { state } = useAdminList()
  const { t, me, invite, addMember, inviteForm, addCandidateForm, email, setEmail, emailError, setEmailError,
    name, setName, supervised, setSupervised, ageBand, setAgeBand, canSupervise, targetError, candidateQuery,
    setCandidateQuery, debouncedCandidateQuery, mode, offersGuests, invitationTeam, candidates, selectMode,
    submitInvite, addCandidate,
    busy, candidateItems } = useMemberInvitation({
    initialMode: guest ? 'guest' : 'existing', onClose: close, open: true, scope, team,
  })
  const items: AdminItem[] = [{ id: 'help', kind: 'notice',
    label: t(scope === 'team' ? 'members.invite.teamDescription' : 'members.invite.organizationDescription',
      { team: invitationTeam?.name ?? '' }) }]
  const sheet = { title: t('members.invite.title'), close: () => { if (!busy) close() }, items }
  if (me?.features?.automaticMembership) items.push({ id: 'setup', kind: 'button', disabled: busy,
    label: t('members.invite.setupAutomatic'), run: automatic })
  if (scope === 'team') {
    items.push({ id: 'method', kind: 'tabs', label: t('members.invite.method'), selected: mode, choices: [
      { id: 'existing', label: t('members.invite.fromOrganization'), run: () => selectMode('existing') },
      { id: 'workspace', label: t('members.invite.inviteByEmail'), run: () => selectMode('workspace') },
      ...(offersGuests ? [{ id: 'guest', label: t('members.guests.invite'), run: () => selectMode('guest') }] : []),
    ] })
  }
  if (offersGuests && mode === 'guest') return <InviteGuest frame={frame} sheet={sheet} teamId={team?.id} />
  const existing = scope === 'team' && mode === 'existing'
  const form = 'invitation'
  if (existing) {
    items.push({ id: 'search', kind: 'field', form, label: t('members.invite.searchOrganization'),
      placeholder: t('members.invite.namePlaceholder'), value: candidateQuery,
      run: values => setCandidateQuery(values.search ?? '') })
    const pending = state(candidates, t('members.invite.searchFailed'), 'search-')
    if (!candidateQuery.trim()) items.push({ id: 'empty', kind: 'notice', label: t('members.invite.namePlaceholder') })
    else if (candidateQuery !== debouncedCandidateQuery || candidates.isFetching) {
      items.push({ id: 'loading', kind: 'loading', label: t('members.invite.searching') })
    } else if (pending) items.push(...pending)
    else if (!candidateItems.length) items.push({ id: 'empty', kind: 'empty', label: t('members.invite.searchEmpty') })
    else for (const candidate of candidateItems) {
      const label = memberDisplayName(candidate.displayName, candidate.email) ?? t('members.invite.newMember')
      items.push({ id: 'candidate-' + candidate.uoaSub, kind: 'row', label, detail: candidate.email ?? undefined,
        avatar: true, run: busy ? undefined : () => void addCandidate(candidate.uoaSub, label) })
    }
  } else {
    items.push({ id: 'email', kind: 'field', form, label: t('members.invite.email'), value: email, required: true,
      error: emailError ?? inviteForm.fieldErrors.email, run: values => {
        setEmail(values.email ?? ''); setEmailError(undefined); inviteForm.reset()
      } },
    { id: 'name', kind: 'field', form, label: t('members.invite.nameOptional'), value: name, limit: 120,
      run: values => setName(values.name ?? '') })
    if (canSupervise) {
      items.push({ id: 'supervised', kind: 'switchRow', label: t('members.invite.supervised'),
        detail: t('members.invite.supervisedHint'), checked: supervised, run: () => setSupervised(!supervised) })
      if (supervised) items.push({ id: 'age', kind: 'select', label: t('supervision.ageBand'), selected: ageBand,
        choices: [{ id: '', label: t('supervision.ageBandNone'), run: () => setAgeBand('') },
          ...SUPERVISION_AGE_BANDS.map(id => ({ id, label: t('supervision.ageBands.' + id), run: () => setAgeBand(id) }))] })
    }
  }
  const error = existing ? addMember.error : invite.error
  const message = existing ? addCandidateForm.formError : targetError ?? inviteForm.formError
  if (message && !isSeatBillingError(error)) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: message })
  if (!existing) items.push({ id: 'send', kind: 'button', primary: true,
    label: t(inviteForm.isPending ? 'members.invite.sending' : 'members.invite.send'),
    disabled: busy || (scope === 'organization' && !invitationTeam),
    run: () => void submitInvite(undefined, !z.string().email().safeParse(email.trim()).success) })
  items.push({ id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: busy, run: sheet.close })
  if (message && isSeatBillingError(error)) return <SeatNotice {...frame} sheet={sheet} error={error} />
  return <AdminContent {...frame} sheet={sheet} />
}

type PendingProps = AccountFrame & {
  scope: MemberRosterScope; teamId?: string; invitation: TeamInvitationRecord; canManage: boolean; onClose: () => void
}

export function PendingInvitation({ scope, teamId, invitation, canManage, onClose, ...frame }: PendingProps) {
  const { t, mutation, error, confirmCancel, setConfirmCancel, name, act, awaitingApproval, pendingAction,
    teamName } = useInvitationActions({ scope, teamId, invitation, canManage, onClose })
  const busy = mutation.isPending
  const close = () => { if (!busy) { if (confirmCancel) setConfirmCancel(false); else onClose() } }
  const items: AdminItem[] = [confirmCancel ? { id: 'confirm', kind: 'notice', tone: 'warning',
    label: t('members.invitationDetails.cancelBody', { name, team: teamName ?? t('team.team') }) }
    : { id: 'person', kind: 'row', label: name, detail: invitation.email ?? undefined, meta: teamName }]
  const sheet = { items, close, title: t(confirmCancel
    ? 'members.invitationDetails.cancelTitle' : 'members.invitationDetails.title') }
  if (confirmCancel) items.push({ id: 'again', kind: 'notice', label: t('members.invitationDetails.inviteAgain') })
  if (awaitingApproval) items.push({ id: 'waiting', kind: 'notice', label: t('members.invitationDetails.awaitingApproval') })
  if (error && !isSeatBillingError(mutation.error)) items.push({ id: 'error', kind: 'notice', label: error, tone: 'danger' })
  if (canManage && !awaitingApproval) {
    if (!confirmCancel) items.push({ id: 'resend', kind: 'button', disabled: busy, run: () => void act('resend'),
      label: t(pendingAction === 'resend' ? 'members.invitationDetails.sending' : 'members.invitationDetails.resend') })
    items.push({ id: 'revoke', kind: 'button', disabled: busy, danger: true,
      label: t(pendingAction === 'revoke' ? 'members.invitationDetails.cancelling' : 'members.invitationDetails.cancel'),
      run: () => confirmCancel ? void act('revoke') : setConfirmCancel(true) })
  }
  items.push({ id: 'cancel', kind: 'button', disabled: busy, run: close,
    label: t(confirmCancel ? 'members.invitationDetails.keep' : 'common.cancel') })
  if (error && isSeatBillingError(mutation.error)) return <SeatNotice {...frame} sheet={sheet} error={mutation.error} />
  return <AdminContent {...frame} sheet={sheet} />
}
