import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useDecideAgentOAuthAuthorization,
  usePendingAgentOAuthAuthorization,
} from '../../../facades/agent-access/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError, FormSuccess } from '../../shared/FormActions'
import { PairingDecision, useGrantedScopes, usePairingTenantReady } from './PairingDecision'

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
 */
export const AuthorizeProgramDialog = ({
  onClose,
  requestId,
}: {
  onClose: () => void
  requestId: string
}) => {
  const { t } = useTranslation('settings')
  const pending = usePendingAgentOAuthAuthorization(requestId)
  const decide = useDecideAgentOAuthAuthorization()
  const tenantReady = usePairingTenantReady()
  const [actionError, setActionError] = useState<string | null>(null)
  // Set once the decision is recorded and the browser is on its way out, so
  // the buttons cannot be pressed a second time while the page unloads.
  const [leaving, setLeaving] = useState(false)

  const requested = useMemo(
    () => pending.data?.requestedScopes ?? [],
    [pending.data?.requestedScopes],
  )
  const [granted, setGranted] = useGrantedScopes(requested)

  const submit = (approve: boolean) => {
    setActionError(null)
    decide.mutate(
      { approve, requestId, scopes: approve ? granted : [] },
      {
        // The server's own words when it has them: "connecting programs is
        // turned off for this organisation" is an answer, "try again" is not.
        onError: (error) => setActionError(formErrorMessage(error, t('pairedAgents.decisionFailed'))),
        onSuccess: (result) => {
          if (!result.redirectTo) {
            setActionError(t('pairedAgents.decisionFailed'))
            return
          }
          setLeaving(true)
          // Leaving Nessie for the program's own address, so a document
          // navigation rather than a route change.
          window.location.assign(result.redirectTo)
        },
      },
    )
  }

  const busy = decide.isPending || leaving
  const host = pending.data?.redirectHost

  return (
    <Dialog
      // Nothing is asking any more when the request is gone, so nothing is
      // described; the error says what happened instead.
      {...(pending.isError ? {} : { description: t('pairedAgents.authorizeDescription') })}
      dismissDisabled={busy}
      onClose={onClose}
      open
      size="lg"
      title={t('pairedAgents.authorizeTitle')}
    >
      <div className="grid gap-4">
        {pending.isError ? (
          <FormError>{t('pairedAgents.invalidAuthorization')}</FormError>
        ) : null}

        {pending.data && !tenantReady ? (
          <p className="text-sm text-[color:var(--tx3)]">
            {t('pairedAgents.chooseContext')}
          </p>
        ) : null}

        <FormError>{actionError}</FormError>

        {leaving && host ? (
          <FormSuccess>{t('pairedAgents.returning', { host })}</FormSuccess>
        ) : null}

        {pending.data && !leaving ? (
          <PairingDecision
            clientName={pending.data.clientName}
            credentialExpiresAt={pending.data.credentialExpiresAt}
            granted={granted}
            note={t('pairedAgents.verifyRedirect', { host: pending.data.redirectHost })}
            onGrantedChange={setGranted}
            requested={requested}
          />
        ) : null}

        <FormActions>
          {pending.isError ? (
            <button className="admin-button admin-button-primary" onClick={onClose} type="button">
              {t('pairedAgents.done')}
            </button>
          ) : (
            <>
              <button
                className="admin-button admin-button-secondary"
                disabled={busy || !pending.data}
                onClick={() => submit(false)}
                type="button"
              >
                {t('pairedAgents.dontAllow')}
              </button>
              <button
                className="admin-button admin-button-primary"
                disabled={busy || !pending.data || granted.length === 0 || !tenantReady}
                onClick={() => submit(true)}
                type="button"
              >
                {busy ? t('pairedAgents.connecting') : t('pairedAgents.allow')}
              </button>
            </>
          )}
        </FormActions>
      </div>
    </Dialog>
  )
}
