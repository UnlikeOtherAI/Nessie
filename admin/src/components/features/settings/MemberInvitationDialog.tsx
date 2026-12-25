import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n/i18n'
import { useSearchParams } from 'react-router-dom'

import { SUPERVISION_AGE_BANDS, type SupervisionAgeBand } from '@nessie/schemas'

import { Checkbox } from '../../primitives/Checkbox'
import { TabBar } from '../../primitives/TabBar'
import { UserAvatar } from '../../shared/UserAvatar'
import { memberDisplayName } from '../../../lib/member-display-name'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { QueryState } from '../../shared/QueryState'
import { useFormSubmit } from '../../../facades/forms/form-errors'
import {
  useAddTeamMember,
  useInviteMember,
  useTeamMemberCandidates,
  type MemberRosterScope,
} from '../../../facades/users/member-roster'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useToasts } from '../../../providers/ToastProvider'
import { activeTeam } from '../../../lib/teams'
import { invitationSentToast, memberAddedToast } from './member-roster-feedback'
import { MemberSeatNotice, isSeatBillingError } from './MemberSeatNotice'
import { GuestInvitationForm } from './GuestInvitationForm'

export type InviteMode = 'existing' | 'workspace' | 'guest'

type MemberInvitationDialogProps = {
  onClose: () => void
  open: boolean
  scope: MemberRosterScope
  /**
   * The team a team-scoped roster is showing. Its invitations and additions go
   * to this team, and the confirmation names it; without one, the team the
   * session is working in is meant, as the routes read it.
   */
  team?: { id: string; name: string }
  /** The tab it opens on; a project's People settings open it on Guest. */
  initialMode?: InviteMode
  /** A project to share with a guest, chosen already. */
  projectId?: string
}

/** One invite dialog for both roster scopes; only teams can add an existing person. */
export function useMemberInvitation({
  initialMode = 'existing', onClose, open, scope, team,
}: MemberInvitationDialogProps) {
  const { t } = useTranslation('settings')
  const { me, token } = useAuthSession()
  const { pushToast } = useToasts()
  const [, setSearchParams] = useSearchParams()
  const invite = useInviteMember(scope, team?.id)
  const addMember = useAddTeamMember(team?.id)
  const teamName = team?.name ?? activeTeam(me)?.label
  const inviteForm = useFormSubmit(invite.mutateAsync)
  const addCandidateForm = useFormSubmit(addMember.mutateAsync)
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState<string | undefined>()
  const [name, setName] = useState('')
  // A team admin may invite somebody to join supervised; the mark lands as they join.
  const [supervised, setSupervised] = useState(false)
  const [ageBand, setAgeBand] = useState<SupervisionAgeBand | ''>('')
  const canSupervise = useIsOrganizationAdmin() && scope === 'team'
  const [targetError, setTargetError] = useState<string | null>(null)
  const [candidateQuery, setCandidateQuery] = useState('')
  const [debouncedCandidateQuery, setDebouncedCandidateQuery] = useState('')
  // This selects a branch of one transient form. It resets when the dialog
  // closes; a URL parameter would outlive the dialog and collide with the page.
  const [mode, setMode] = useState<InviteMode>(initialMode)
  // Project guests are a team's, and never a family's (docs/standards/project-guests.md).
  const offersGuests = scope === 'team' && me?.context.teamInterface !== 'family'
  const emailRef = useRef<HTMLInputElement | null>(null)
  const currentTeam = activeTeam(me)
  const invitationTeam = team ?? (currentTeam ? { id: currentTeam.teamId, name: currentTeam.label } : undefined)
  const candidates = useTeamMemberCandidates(
    debouncedCandidateQuery,
    open && scope === 'team',
    team?.id,
  )

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedCandidateQuery(candidateQuery), 200)
    return () => window.clearTimeout(timer)
  }, [candidateQuery])

  const resetInviteForm = inviteForm.reset
  const resetAddCandidateForm = addCandidateForm.reset

  // Reset when the dialog closes, not when it opens: an effect runs after the
  // opened dialog paints, so resetting then could discard a choice already made.
  useEffect(() => {
    if (open) return
    setTargetError(null)
    setEmail('')
    setEmailError(undefined)
    setName('')
    setSupervised(false)
    setAgeBand('')
    resetInviteForm()
    resetAddCandidateForm()
    setCandidateQuery('')
    setDebouncedCandidateQuery('')
    setMode(initialMode)
  }, [initialMode, open, resetAddCandidateForm, resetInviteForm])

  const selectMode = (next: InviteMode) => setMode(next)

  const submitInvite = async (event?: FormEvent<HTMLFormElement>, invalidEmail = false) => {
    event?.preventDefault()
    setTargetError(null)
    const address = email.trim()
    if (!address) {
      setEmailError(t('members.invite.emailRequired'))
      return
    }
    if (invalidEmail || emailRef.current?.validity.typeMismatch) {
      setEmailError(t('members.invite.emailInvalid'))
      return
    }
    setEmailError(undefined)
    if (scope === 'organization' && !invitationTeam) return
    const result = await inviteForm.submit({
      email: address,
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(scope === 'organization' ? { teamIds: [invitationTeam!.id] } : {}),
      ...(canSupervise && supervised ? { supervision: { ageBand: ageBand || null } } : {}),
    })
    if (!result) return
    if (!result.failedTeamIds?.length) {
      pushToast(invitationSentToast(
        address,
        invitationTeam ? [invitationTeam.name] : teamName ? [teamName] : [],
        i18n.resolvedLanguage ?? i18n.language,
        t,
      ))
      onClose()
      return
    }
    // A one-team invitation cannot partially succeed. Keep the draft if UOA
    // reports that this team was refused without rejecting the request.
    setTargetError(t('members.invite.teamFailure'))
  }

  const addCandidate = async (uoaSub: string, candidateName: string) => {
    const result = await addCandidateForm.submit({ uoaSub })
    if (!result) return
    pushToast(memberAddedToast(candidateName, teamName, t))
    onClose()
  }

  const busy = inviteForm.isPending || addCandidateForm.isPending
  const candidateItems = candidates.data?.data.items ?? []

  return { t, me, token, setSearchParams, invite, addMember, inviteForm, addCandidateForm, email, setEmail,
    emailError, setEmailError, name, setName, supervised, setSupervised, ageBand, setAgeBand, canSupervise,
    targetError, candidateQuery, setCandidateQuery, debouncedCandidateQuery, mode, offersGuests, emailRef,
    invitationTeam, candidates,
    selectMode, submitInvite, addCandidate, busy, candidateItems }
}

export const MemberInvitationDialog = ({
  initialMode = 'existing', onClose, open, projectId, scope, team,
}: MemberInvitationDialogProps) => {
  const { t, me, token, setSearchParams, invite, addMember, inviteForm, addCandidateForm, email, setEmail,
    emailError, setEmailError, name, setName, supervised, setSupervised, ageBand, setAgeBand, canSupervise,
    targetError, candidateQuery, setCandidateQuery, debouncedCandidateQuery, mode, offersGuests, emailRef,
    invitationTeam, candidates,
    selectMode, submitInvite, addCandidate, busy, candidateItems } =
    useMemberInvitation({ initialMode, onClose, open, scope, team })
  return (
    <Dialog
      description={t(scope === 'team' ? 'members.invite.teamDescription' : 'members.invite.organizationDescription',
        { team: invitationTeam?.name ?? '' })}
      dismissDisabled={busy}
      initialFocusRef={scope === 'organization' || mode === 'workspace' ? emailRef : undefined}
      onClose={onClose}
      open={open}
      title={t('members.invite.title')}
    >
      <div className="space-y-4">
        {/*
          Rule zero's in-context doorway: inviting people one at a time is
          exactly where "should they just join automatically?" occurs to
          someone, so the answer is offered here rather than only on a tab they
          would have to already know about.
        */}
        {me?.features?.automaticMembership === true ? <p className="text-xs text-[color:var(--tx3)]">
          {t('members.invite.manyPeople')}{' '}
          <button
            className="underline underline-offset-2"
            onClick={() => {
              onClose()
              setSearchParams((current) => {
                const updated = new URLSearchParams(current)
                updated.set('tab', 'automatic')
                return updated
              }, { replace: true })
            }}
            type="button"
          >
            {t('members.invite.setupAutomatic')}
          </button>{' '}
          {t('members.invite.instead')}
        </p> : null}
        {scope === 'team' ? (
          <TabBar
            ariaLabel={t('members.invite.method')}
            idPrefix="member-invite"
            items={[
              { compactLabel: t('members.invite.organization'), label: t('members.invite.fromOrganization'), value: 'existing' },
              { compactLabel: t('members.invite.byEmail'), label: t('members.invite.inviteByEmail'), value: 'workspace' },
              ...(offersGuests ? [{
                compactLabel: t('members.guests.tab'), label: t('members.guests.invite'), value: 'guest' as const,
              }] : []),
            ]}
            onChange={selectMode}
            value={mode}
          />
        ) : null}

        {offersGuests && mode === 'guest' ? (
          <div id="member-invite-tabpanel-guest" role="tabpanel">
            {/* Nessie's own team id, or none for the session's team: `activeTeam(me)` names UOA's. */}
            <GuestInvitationForm onCancel={onClose} onSent={onClose} projectId={projectId}
              teamId={team?.id} />
          </div>
        ) : scope === 'team' && mode === 'existing' ? (
          <div className="space-y-3" id="member-invite-tabpanel-existing" role="tabpanel">
            <label className="block text-sm font-medium text-[color:var(--tx)]" htmlFor="member-search">
              {t('members.invite.searchOrganization')}
            </label>
            <Input
              autoComplete="off"
              id="member-search"
              onChange={(event) => setCandidateQuery(event.target.value)}
              placeholder={t('members.invite.namePlaceholder')}
              value={candidateQuery}
            />
            {debouncedCandidateQuery.trim() ? <QueryState
              className="py-2"
              emptyLabel={t('members.invite.searchEmpty')}
              errorLabel={t('members.invite.searchFailed')}
              isEmpty={candidateItems.length === 0}
              loadingLabel={t('members.invite.searching')}
              query={candidates}
            >
            {() => (
            <div className="divide-y divide-[color:var(--sep)]">
              {candidateItems.map((candidate) => {
                const candidateName = memberDisplayName(candidate.displayName, candidate.email)
                return (
                  <button
                    className="flex w-full items-center gap-3 py-3 text-left hover:bg-[color:var(--main-hover)]"
                    disabled={busy || candidates.data?.data.permissions.addMember !== true}
                    key={candidate.uoaSub}
                    onClick={() => void addCandidate(candidate.uoaSub, candidateName ?? t('members.invite.newMember'))}
                    type="button"
                  >
                    <UserAvatar
                      avatarUrl={candidate.avatarImageUrl}
                      displayName={candidateName ?? t('members.member')}
                      size={32}
                      token={token}
                      uoaSub={candidate.uoaSub}
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-[color:var(--tx)]">
                        {candidateName ?? t('members.unnamed')}
                      </span>
                      {candidate.email ? <span className="block truncate text-sm text-[color:var(--tx3)]">{candidate.email}</span> : null}
                    </span>
                  </button>
                )
              })}
            </div>
            )}
            </QueryState> : null}
            {addCandidateForm.formError && isSeatBillingError(addMember.error)
              ? <MemberSeatNotice error={addMember.error} onClose={onClose} />
              : <FormError>{addCandidateForm.formError}</FormError>}
          </div>
        ) : (
          <form className="space-y-4" noValidate onSubmit={(event) => void submitInvite(event)}>
            <FormField error={emailError ?? inviteForm.fieldErrors.email} id="invite-email" label={t('members.invite.email')} required>
              <Input
                autoComplete="email"
                id="invite-email"
                onChange={(event) => {
                  setEmail(event.target.value)
                  setEmailError(undefined)
                  inviteForm.reset()
                }}
                ref={emailRef}
                type="email"
                value={email}
              />
            </FormField>
            <div className="space-y-2">
              <label className="block text-sm font-medium text-[color:var(--tx)]" htmlFor="invite-name">{t('members.invite.nameOptional')}</label>
              <Input id="invite-name" maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
            </div>
            {canSupervise ? (
              <div className="space-y-2" data-testid="invite-supervised">
                <Checkbox checked={supervised} description={t('members.invite.supervisedHint')}
                  label={t('members.invite.supervised')} onChange={setSupervised} target="row" />
                {supervised ? (
                  <div className="space-y-1">
                    <label className="block text-sm font-medium text-[color:var(--tx)]" htmlFor="invite-age">
                      {t('supervision.ageBand')}
                    </label>
                    <Select id="invite-age" onChange={(event) => setAgeBand(event.target.value as SupervisionAgeBand | '')}
                      value={ageBand}>
                      <option value="">{t('supervision.ageBandNone')}</option>
                      {SUPERVISION_AGE_BANDS.map((band) => (
                        <option key={band} value={band}>{t(`supervision.ageBands.${band}`)}</option>
                      ))}
                    </Select>
                  </div>
                ) : null}
              </div>
            ) : null}
            {inviteForm.formError && isSeatBillingError(invite.error)
              ? <MemberSeatNotice error={invite.error} onClose={onClose} />
              : <FormError>{targetError ?? inviteForm.formError}</FormError>}
            <FormActions>
              <button className="admin-button admin-button-secondary" disabled={busy} onClick={onClose} type="button">{t('common.cancel')}</button>
              <button className="admin-button admin-button-primary"
                disabled={busy || (scope === 'organization' && !invitationTeam)}
                type="submit">{inviteForm.isPending ? t('members.invite.sending') : t('members.invite.send')}</button>
            </FormActions>
          </form>
        )}
      </div>
    </Dialog>
  )
}
