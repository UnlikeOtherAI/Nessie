import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useDecideAgentOAuthAuthorization,
  usePendingAgentOAuthAuthorization,
} from '../../../facades/agent-access/hooks'
import { openExternalAuthorizationUrl } from '../../../lib/open-external-url'
import { activeTeam } from '../../../lib/teams'
import { EntryHold } from '../../../providers/EntryStageProvider'
import { openingTeamIdentity } from '../../../lib/opening-team'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Button } from '../../primitives/Button'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { AuthorizationTeamsProgress } from './AuthorizationTeamsProgress'
import { AuthorizeProgramTeams } from './AuthorizeProgramTeams'
import { countOtherProgramTeams, pendingTeamLabel } from './authorization-team-steps'
import { hasMailScope } from './paired-agent-presentation'
import { MailboxChoices, useMailboxSelection } from './MailboxChoices'
import { PairingDecision, useGrantedScopes, usePairingTenantReady, useTeamAvatarConsent } from './PairingDecision'
import { useAuthorizationTeamSteps } from './useAuthorizationTeamSteps'

/**
 * A program signing in through OAuth — ChatGPT, Claude, Claude Code — lands
 * here with `?authorize=<request>`, sent by Nessie's authorize endpoint.
 *
 * The same decision the device dialog asks, on the same panel; what differs is
 * where the person goes next. Allow or Don't allow, the browser leaves for the
 * program's own address with the answer on it, because the program is waiting
 * there and nothing on this page would tell it otherwise. The address's host
 * is named before the choice: the program's name is whatever it calls itself,
 * and that host is the one fact on the screen it could not simply claim.
 *
 * It may also let the program into further teams of this organisation. Those
 * are added after Allow, one switch at a time (`useAuthorizationTeamSteps`),
 * and the browser leaves once they are.
 */
export function useAuthorization({ onClose, requestId, standalone = false }: {
  onClose: () => void; requestId: string; standalone?: boolean
}) {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const pending = usePendingAgentOAuthAuthorization(requestId)
  const decide = useDecideAgentOAuthAuthorization()
  const tenantReady = usePairingTenantReady()
  const [actionError, setActionError] = useState<string | null>(null)
  // Keep the recorded decision's callback in memory so a failed handoff can
  // be retried without minting a second code or submitting consent twice.
  const [handoff, setHandoff] = useState<{
    url: string; status: 'opening' | 'failed' | 'sent'
  } | null>(null)
  const returnToProgram = useCallback(async (url: string) => {
    setHandoff({ url, status: 'opening' })
    try {
      const transport = await openExternalAuthorizationUrl(url, { requireMobileAcknowledgement: true })
      if (transport === 'browser') window.location.assign(url)
      else setHandoff({ url, status: 'sent' })
    } catch {
      setHandoff({ url, status: 'failed' })
    }
  }, [])
  // Allowed with further teams, until the refreshed request shows the steps.
  const [continuing, setContinuing] = useState(false)

  const requested = useMemo(
    () => pending.data?.requestedScopes ?? [],
    [pending.data?.requestedScopes],
  )
  const selection = useGrantedScopes(requested, requestId)
  const { granted } = selection
  const [allTeams, setAllTeams] = useState(false)
  const teamAvatar = useTeamAvatarConsent(pending.data?.teamAvatarConsent, !allTeams)
  const chooseAllTeams = (all: boolean) => {
    teamAvatar.clear()
    setAllTeams(all)
  }
  // Each team the approval reaches gets its own choice, including this one.
  const { mailboxes, setMailboxes, decisionError } = useMailboxSelection(requestId)

  const progress = pending.data?.progress
  const stepping = Boolean(progress)
  const steps = useAuthorizationTeamSteps({ progress, requestId, returnToProgram, decisionError })

  const submit = (approve: boolean) => {
    setActionError(null)
    decide.mutate(
      {
        allTeams: approve && allTeams,
        approve,
        mailboxSelections: approve && granted.includes('mail_read') ? mailboxes : [],
        ...(approve && hasMailScope(granted) && !granted.includes('mail_read')
          ? { mailboxSelections: mailboxes }
          : {}),
        requestId,
        scopes: approve ? granted : [],
        teamAvatarConsent: approve ? teamAvatar.proof : undefined,
      },
      {
        onError: (error) => setActionError(decisionError(error)),
        onSuccess: (result) => {
          // Further teams to add: the refreshed request carries the progress
          // that turns this screen into the steps.
          if (!result.redirectTo && result.remaining.length > 0) {
            if (standalone) onClose()
            else setContinuing(true)
            return
          }
          if (!result.redirectTo) {
            setActionError(t('pairedAgents.decisionFailed'))
            return
          }
          void returnToProgram(result.redirectTo)
        },
      },
    )
  }

  const busy = decide.isPending || (continuing && !stepping)
    || (steps.state.kind === 'cancelling' && !steps.state.failed)
    || (stepping && (steps.state.kind === 'working' || steps.state.kind === 'leaving'))
  const choosingMail = stepping && steps.state.kind === 'choosing-mail'
  const currentTeam = activeTeam(me)?.label
  const otherTeamCount = useMemo(() => countOtherProgramTeams(me), [me])

  return { t, me, pending, tenantReady, actionError, handoff, returnToProgram, selection, granted, allTeams,
    teamAvatar, chooseAllTeams, mailboxes, setMailboxes, progress, stepping, steps, submit, busy, choosingMail,
    currentTeam, otherTeamCount }
}

export const AuthorizeProgramDialog = ({
  onClose,
  standalone = false,
  requestId,
}: {
  onClose: () => void
  standalone?: boolean
  requestId: string
}) => {
  const { t, me, pending, tenantReady, actionError, handoff, returnToProgram, selection, granted, allTeams,
    teamAvatar, chooseAllTeams, mailboxes, setMailboxes, progress, stepping, steps, submit, busy, choosingMail,
    currentTeam, otherTeamCount } = useAuthorization({ onClose, requestId, standalone })
  if (standalone && pending.isPending) return <EntryHold identity={openingTeamIdentity({ me })} />

  if (handoff) {
    const host = new URL(handoff.url, window.location.href).host
    return <Dialog open onClose={onClose} title={t('pairedAgents.authorizeTitle')}>
      <p role="status">{t(handoff.status === 'failed' ? 'pairedAgents.returnFailed'
        : handoff.status === 'sent' ? 'pairedAgents.returnSent' : 'pairedAgents.returning', { host })}</p>
      <FormActions>
        {handoff.status === 'failed' && <button className="admin-button admin-button-primary" type="button"
          onClick={() => void returnToProgram(handoff.url)}>{t('pairedAgents.openCallback', { host })}</button>}
        <button className="admin-button" type="button" onClick={onClose}>{t('pairedAgents.done')}</button>
      </FormActions>
    </Dialog>
  }

  const cancellation = steps.state.kind === 'cancelling' ? steps.state : null
  const stepError = steps.state.kind === 'failed' || steps.state.kind === 'choosing-mail'
    ? steps.state.message : cancellation?.failed ? t('pairedAgents.cancelFailed') : null
  return (
    <Dialog
      // Nothing is asking any more when the request is gone, so nothing is
      // described; the error says what happened instead.
      // Described once there is a request to decide: a resumed approval
      // loading after a team switch is not one.
      {...(pending.data && !stepping ? { description: t('pairedAgents.authorizeDescription') } : {})}
      dismissDisabled={busy}
      onClose={onClose}
      open
      size="lg"
      title={t('pairedAgents.authorizeTitle')}
    >
      <div className="grid gap-4">
        {/* While stepping through teams the request is refreshed as each is
            added, and the last refresh can land after the approval finished:
            the steps say how it ended, not that read. */}
        {pending.isError && !stepping ? (
          <FormError>{t('pairedAgents.invalidAuthorization')}</FormError>
        ) : null}

        {pending.data && !tenantReady ? (
          <p className="text-sm text-[color:var(--tx3)]">
            {t('pairedAgents.chooseContext')}
          </p>
        ) : null}

        <FormError>{stepError ?? actionError}</FormError>

        {pending.data && progress && !cancellation && steps.state.kind !== 'leaving' && steps.state.kind !== 'failed' ? (
          <AuthorizationTeamsProgress
            clientName={pending.data.clientName}
            progress={progress}
            state={steps.state}
          />
        ) : null}

        {choosingMail ? (
          <MailboxChoices onSelectedChange={setMailboxes} requestKey={requestId} selected={mailboxes} />
        ) : null}

        {pending.data && !progress && !cancellation ? (
          <PairingDecision
            clientName={pending.data.clientName}
            credentialExpiresAt={pending.data.credentialExpiresAt}
            disabled={busy}
            lastsWhileUsed={pending.data.lastsWhileUsed === true}
            {...selection}
            mail={{ onSelectedChange: setMailboxes, requestKey: requestId, selected: mailboxes }}
            note={t('pairedAgents.verifyRedirect', { host: pending.data.redirectHost })}
            teamAvatar={teamAvatar.choice}
          >
            {pending.data.resourceTeamId ? <p>{t('pairedAgents.singleTeam', { team: pending.data.resourceTeamId })}</p> : <AuthorizeProgramTeams all={allTeams} currentTeam={currentTeam ?? me?.context.teamId ?? ''} onChange={chooseAllTeams} otherTeamCount={otherTeamCount} />}
          </PairingDecision>
        ) : null}

        <FormActions>
          {cancellation ? (
            <Button loading={!cancellation.failed} onClick={steps.cancel} variant="primary">
              {t(cancellation.failed ? 'pairedAgents.retryCancel' : 'pairedAgents.cancelling')}
            </Button>
          ) : pending.isError || steps.state.kind === 'failed' ? (
            <button className="admin-button admin-button-primary" onClick={onClose} type="button">
              {t('pairedAgents.done')}
            </button>
          ) : stepping ? (
            choosingMail ? (
              <>
                <button className="admin-button admin-button-secondary" onClick={steps.cancel} type="button">
                  {t('pairedAgents.cancelConnecting')}
                </button>
                {/* Nothing ticked adds the team without mail. */}
                <button
                  className="admin-button admin-button-primary"
                  onClick={() => steps.addTeam(mailboxes)}
                  type="button"
                >
                  {mailboxes.length > 0
                    ? t('pairedAgents.mail.addTeamWithMail')
                    : t('pairedAgents.mail.addTeamWithoutMail')}
                </button>
              </>
            ) : steps.state.kind === 'blocked' ? (
              <>
                <button className="admin-button admin-button-secondary" onClick={steps.cancel} type="button">
                  {t('pairedAgents.cancelConnecting')}
                </button>
                <button
                  className="admin-button admin-button-primary"
                  onClick={() => {
                    if (steps.state.kind === 'blocked') steps.skip(steps.state.pending)
                  }}
                  type="button"
                >
                  {t(pending.data?.allTeams || allTeams ? 'pairedAgents.skipTeamMail' : 'pairedAgents.continueWithout', { team: pendingTeamLabel(me, steps.state.pending) })}
                </button>
              </>
            ) : null
          ) : pending.data ? (
            <>
              <button
                className="admin-button admin-button-secondary"
                disabled={busy}
                onClick={() => submit(false)}
                type="button"
              >
                {t('pairedAgents.dontAllow')}
              </button>
              <button
                className="admin-button admin-button-primary"
                disabled={busy || granted.length === 0 || !tenantReady}
                onClick={() => submit(true)}
                type="button"
              >
                {busy ? t('pairedAgents.connecting') : t('pairedAgents.allow')}
              </button>
            </>
          ) : null}
        </FormActions>
      </div>
    </Dialog>
  )
}
