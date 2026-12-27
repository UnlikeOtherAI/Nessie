import { AuthorizeProgramTeams } from './AuthorizeProgramTeams'
import { countOtherProgramTeams } from './authorization-team-steps'
import { activeTeam } from '../../../lib/teams'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useDecideAgentAuthorization,
  usePendingAgentAuthorization,
} from '../../../facades/agent-access/hooks'
import { CodeInput } from '../../primitives/CodeInput'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError, FormSuccess } from '../../shared/FormActions'
import { useMailboxSelection } from './MailboxChoices'
import { hasMailScope } from './paired-agent-presentation'
import { PairingDecision, useGrantedScopes, usePairingTenantReady, useTeamAvatarConsent } from './PairingDecision'

type PairAgentDialogProps = {
  /** From `?code=`, the agent's own `verification_uri_complete`. */
  initialCode?: string
  onClose: () => void
  open: boolean
}

/**
 * Pairing an agent: the code, then the decision.
 *
 * It was the top half of the page, so a screen somebody opens to *review* what
 * they have lent out led with a form for lending more. It is a dialog now, and
 * it still carries both steps — a code with nothing to decide is not a pairing,
 * and the decision is the whole point of typing one.
 */
export function usePairAgent({ initialCode, onClose, open }: PairAgentDialogProps) {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const [allTeams, setAllTeams] = useState(false)
  // Re-entering a cancelled code starts a new review. Retrying a refused
  // save without editing the code keeps the choices the person just made.
  const [{ code, review }, setCode] = useReducer(
    (entry: { code: string; review: number }, code: string) => ({ code, review: entry.review + 1 }),
    { code: '', review: 0 },
  )
  const reviewKey = `device:${review}:${me?.context.teamId ?? ''}`
  const [decided, setDecided] = useState<'allowed' | 'refused' | null>(null)
  // A failed decision has to be visible: silently leaving a credential live is
  // the one outcome a person must never be left guessing at.
  const [actionError, setActionError] = useState<string | null>(null)
  const firstInput = useRef<HTMLInputElement | null>(null)
  const complete = /^[A-Z0-9]{8}$/.test(code)

  const pending = usePendingAgentAuthorization(open && complete && !decided ? code : '')
  const decide = useDecideAgentAuthorization()
  const teamAvatar = useTeamAvatarConsent(pending.data?.teamAvatarConsent, !allTeams)
  const chooseAllTeams = (all: boolean) => {
    teamAvatar.clear()
    setAllTeams(all)
  }

  const requested = useMemo(
    () => pending.data?.requestedScopes ?? [],
    [pending.data?.requestedScopes],
  )
  const selection = useGrantedScopes(requested, reviewKey)
  const { granted } = selection
  const { mailboxes, setMailboxes, decisionError } = useMailboxSelection(reviewKey)

  // The agent prints a `verification_uri_complete` carrying the code, so
  // arriving from it should land on the decision, not on a form to retype it.
  useEffect(() => {
    if (open && initialCode) {
      setCode(initialCode.toUpperCase().replace(/[^A-Z0-9]/g, ''))
    }
  }, [initialCode, open])

  const tenantReady = usePairingTenantReady()
  const otherTeamCount = useMemo(() => countOtherProgramTeams(me), [me])
  const canReview = complete && Boolean(pending.data) && !pending.isError

  const changeCode = (next: string) => {
    chooseAllTeams(false)
    setCode(next)
    setDecided(null)
    setActionError(null)
  }

  const close = () => {
    changeCode('')
    onClose()
  }

  const submit = (approve: boolean) => {
    if (!canReview || decide.isPending || (approve && (!tenantReady || granted.length === 0))) return
    setActionError(null)
    decide.mutate(
      {
        approve, allTeams: approve && allTeams,
        mailboxSelections: approve && granted.includes('mail_read') ? mailboxes : [],
        ...(approve && hasMailScope(granted) && !granted.includes('mail_read')
          ? { mailboxSelections: mailboxes }
          : {}),
        scopes: approve ? granted : [],
        teamAvatarConsent: approve ? teamAvatar.proof : undefined,
        userCode: code,
      },
      {
        onError: (error) => setActionError(decisionError(error)),
        onSuccess: () => setDecided(approve ? 'allowed' : 'refused'),
      },
    )
  }

  return { t, me, allTeams, code, changeCode, reviewKey, decided, actionError, firstInput, complete,
    pending, decide, teamAvatar, chooseAllTeams, selection, granted, mailboxes, setMailboxes, tenantReady, canReview,
    close, submit, otherTeamCount }
}

export const PairAgentDialog = ({ initialCode, onClose, open }: PairAgentDialogProps) => {
  const { t, me, allTeams, code, changeCode, reviewKey, decided, actionError, firstInput, complete,
    pending, decide, teamAvatar, chooseAllTeams, selection, granted, mailboxes, setMailboxes, tenantReady, canReview,
    close, submit, otherTeamCount } = usePairAgent({ initialCode, onClose, open })
  return (
    <Dialog
      description={t('pairedAgents.dialogDescription')}
      dismissDisabled={decide.isPending}
      initialFocusRef={firstInput}
      footer={<>{decided ? (
        <FormActions>
          <button className="admin-button admin-button-primary" onClick={close} type="button">
            {t('pairedAgents.done')}
          </button>
        </FormActions>
      ) : canReview ? (
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={decide.isPending}
            onClick={() => submit(false)} type="button">{t('pairedAgents.dontAllow')}</button>
          <button className="admin-button admin-button-primary"
            disabled={decide.isPending || granted.length === 0 || !tenantReady}
            onClick={() => submit(true)} type="button">
            {decide.isPending ? t('pairedAgents.pairing') : t('pairedAgents.allow')}
          </button>
        </FormActions>
      ) : null}</>}
      onClose={close}
      open={open}
      size="lg"
      title={t('pairedAgents.pair')}
    >
      <div className="grid gap-4">
        <CodeInput
          disabled={decide.isPending || Boolean(decided)}
          initialFocusRef={firstInput}
          label={t('pairedAgents.code')}
          onChange={changeCode}
          value={code}
          size="large"
        />

        {!tenantReady ? (
          <p className="text-sm text-[color:var(--tx3)]">
            {t('pairedAgents.chooseContext')}
          </p>
        ) : null}

        <FormError>{actionError}</FormError>

        {decided ? (
          <FormSuccess>
            {decided === 'allowed'
              ? t('pairedAgents.allowed')
              : t('pairedAgents.refused')}
          </FormSuccess>
        ) : null}

        <FormError>
          {complete && !decided && pending.isError
            ? t('pairedAgents.invalidCode')
            : undefined}
        </FormError>

        {canReview && pending.data && !decided ? (
          <PairingDecision
            clientName={pending.data.clientName}
            credentialExpiresAt={pending.data.credentialExpiresAt}
            disabled={decide.isPending}
            lastsWhileUsed={pending.data.lastsWhileUsed === true}
            {...selection}
            mail={{ onSelectedChange: setMailboxes, requestKey: reviewKey, selected: mailboxes }}
            // The old copy said "Untrusted — this name is whatever the agent
            // calls itself", which is exactly right and reads as jargon. The
            // fact survives; the word does not.
            note={t('pairedAgents.verifyClient')}
            teamAvatar={teamAvatar.choice}
          >
            <AuthorizeProgramTeams all={allTeams} currentTeam={activeTeam(me)?.label ?? me?.context.teamId ?? ''} onChange={chooseAllTeams} otherTeamCount={otherTeamCount} />
          </PairingDecision>
        ) : null}

      </div>
    </Dialog>
  )
}
