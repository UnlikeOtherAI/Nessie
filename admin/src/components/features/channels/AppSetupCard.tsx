import { Skeleton } from '../../primitives/Skeleton'
import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import {
  ODOO_CATALOG_ID, AppSetupCardSchema, isAppConnectionFailureCode,
  type AppSetupCardPresenter, type ConnectionFieldValues,
} from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../navigation/useOpenRoute'

import {
  useAppConnectionRequestCard,
  useBeginAppConnectionRequest,
  useAppConnectionRecoveryAction,
  useChooseAppConnectionResource,
  useSubmitAppConnectionClient,
} from '../../../facades/app-connection-requests/hooks'
import { createAppConnectAuthorizationLauncher } from '../../../facades/apps/connect-hooks'
import { ownClientInstructions } from '../apps/app-connect-copy'
import { AppConnectionGuide } from '../apps/AppConnectionGuide'
import { connectionFieldErrorsFrom } from '../apps/connection-field-copy'
import { AppIcon } from '../apps/AppIcon'
import { AppTrustBadge } from '../apps/AppTrustBadge'
import { appTrustBadge } from '../apps/app-trust'
import { Pill, type PillTone } from '../../primitives/Pill'
import { AppSetupKeyForm, AppSetupSignInFields } from './AppSetupConnectionForms'
import { AppSetupFailureNote, AppSetupResources } from './AppSetupOwnApp'
import { AppOwnClientForm, AppRedirectUri } from '../apps/AppOwnClientForm'

const statusKey: Record<AppSetupCardPresenter['status'], string> = {
  awaiting_grant: 'needsPermission', awaiting_scope_upgrade: 'widerScope', cancelled: 'cancelled',
  connecting: 'signingIn', expired: 'expired', failed: 'couldNotConnect', needs_secret: 'needsApiKey',
  needs_client: 'needsOwnApp',
  offered: 'readyToConnect', ready: 'connected', selecting_resources: 'chooseResources', superseded: 'superseded',
}

const statusTone: Record<AppSetupCardPresenter['status'], PillTone> = {
  awaiting_grant: 'warning',
  awaiting_scope_upgrade: 'warning',
  cancelled: 'muted',
  connecting: 'accent',
  expired: 'muted',
  failed: 'danger',
  needs_client: 'warning',
  needs_secret: 'warning',
  offered: 'accent',
  ready: 'success',
  selecting_resources: 'warning',
  superseded: 'muted',
}



/**
 * First-party app setup card. Its message metadata holds only a request id;
 * every fact rendered here comes from the authenticated presenter query.
 */
export const AppSetupCard = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const parsed = AppSetupCardSchema.safeParse(metadata?.appSetupCard)
  const requestId = parsed.success ? parsed.data.card.requestId : undefined
  const request = useAppConnectionRequestCard(requestId)
  const begin = useBeginAppConnectionRequest()
  const recoveryAction = useAppConnectionRecoveryAction()
  const submitClient = useSubmitAppConnectionClient()
  const chooseResource = useChooseAppConnectionResource()
  const openRoute = useOpenRoute()
  const { pathname, search, hash } = useLocation()
  const [secretFailed, setSecretFailed] = useState(false)
  // Kept beyond the mutation's reset, so a refused address is named beside its field.
  const [secretRefusal, setSecretRefusal] = useState<unknown>(null)
  const [clientRefusal, setClientRefusal] = useState<unknown>(null)
  const [blockedAuthorizationUrl, setBlockedAuthorizationUrl] = useState<string | null>(null)
  const launcher = useMemo(
    () => createAppConnectAuthorizationLauncher(window),
    [],
  )

  // The URL lives only in this closure/component state. A reload or a second
  // device asks the server to mint a fresh authorization flow.
  const openSignIn = (result: { status: string; authorizationUrl?: string }) => {
    if (result.status !== 'authorize' || !result.authorizationUrl) return
    if (launcher.open(result.authorizationUrl) === null) {
      setBlockedAuthorizationUrl(result.authorizationUrl)
    }
  }

  const connect = (catalogEntryId: string, connectionFields?: ConnectionFieldValues) => {
    if (!requestId) return
    setBlockedAuthorizationUrl(null)
    begin.mutate({ catalogEntryId, requestId,
      ...(connectionFields ? { connectionFields: { ...connectionFields } } : {}) },
      { onSuccess: openSignIn })
  }

  return (
    <AppSetupCardView
      card={request.data}
      connectingCatalogEntryId={begin.isPending ? begin.variables?.catalogEntryId : undefined}
      onConnect={connect}
      onOpenIntegration={(path) => { void openRoute(path, { state: { consentReturnPath: `${pathname}${search}${hash}` } }) }}
      actionPending={recoveryAction.isPending || submitClient.isPending || chooseResource.isPending}
      refreshing={request.fetchStatus !== 'idle'}
      onRetry={() => { void request.refetch() }}
      actionError={
        begin.isError || recoveryAction.isError || secretFailed || chooseResource.isError
        || (request.data?.status === 'needs_client' && clientRefusal != null)
      }
      onClient={(client) => {
        if (!requestId) return
        setBlockedAuthorizationUrl(null)
        // Saving the client starts the sign-in; the secret is dropped from
        // the mutation as soon as it settles.
        setClientRefusal(null)
        submitClient.mutate({ ...client, requestId,
          ...(client.connectionFields ? { connectionFields: { ...client.connectionFields } } : {}) },
        { onError: setClientRefusal, onSettled: () => submitClient.reset(), onSuccess: openSignIn })
      }}
      onResource={(resourceId) => requestId && chooseResource.mutate({ requestId, resourceId })}
      onResume={() => requestId && recoveryAction.mutate({ requestId, action: 'resume' })}
      onSecret={(secret, connectionFields) => {
        setSecretFailed(false)
        setSecretRefusal(null)
        if (requestId) recoveryAction.mutate({ requestId, action: 'secret', secret,
          ...(connectionFields ? { connectionFields: { ...connectionFields } } : {}) },
          {
            onError: (error) => { setSecretFailed(true); setSecretRefusal(error) },
            onSettled: () => recoveryAction.reset(),
          })
      }}
      secretRefusal={secretRefusal}
      beginRefusal={begin.error}
      clientRefusal={clientRefusal}
      requestId={requestId}
      unavailable={request.isError}
      blockedAuthorizationUrl={blockedAuthorizationUrl}
    />
  )
}

export const AppSetupCardView = ({
  card,
  actionPending, actionError, refreshing, onRetry, onClient, onResource, onResume, onSecret,
  secretRefusal, beginRefusal, clientRefusal,
  blockedAuthorizationUrl,
  connectingCatalogEntryId,
  onConnect,
  onOpenIntegration,
  requestId,
  unavailable,
}: {
  card: AppSetupCardPresenter | undefined
  actionPending?: boolean
  actionError?: boolean
  refreshing?: boolean
  onRetry?: () => void
  onClient?: (client: { clientId: string; clientSecret: string; connectionFields?: ConnectionFieldValues }) => void
  onResource?: (resourceId: string) => void
  onResume?: () => void
  onSecret?: (secret: string, connectionFields: ConnectionFieldValues | undefined) => void
  /** The server's answer to the last key submission, when it refused one. */
  secretRefusal?: unknown
  /** The server's answer to the last Connect, when it refused the connection details. */
  beginRefusal?: unknown
  /** The server's answer to the last own-client submission, when it refused the connection details. */
  clientRefusal?: unknown
  blockedAuthorizationUrl?: string | null
  connectingCatalogEntryId?: string
  onConnect?: (catalogEntryId: string, connectionFields?: ConnectionFieldValues) => void
  /** A built-in app connects on its Integrations page; this opens it. */
  onOpenIntegration?: (path: string) => void
  requestId?: string
  unavailable: boolean
}) => {
  const { t } = useTranslation('channels')
  const [showOtherApps, setShowOtherApps] = useState(false)
  // Where an OAuth app at the customer's own address signs in: asked when its
  // Connect is pressed, and kept for its own-client form if one is needed.
  const [signInFieldsFor, setSignInFieldsFor] = useState<string | null>(null)
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  // A write can finish before its presenter refresh. The previous step is no longer safe to submit.
  const busy = Boolean(actionPending || refreshing)
  useTranscriptRowRetention(busy)
  if (!requestId) return null
  if (unavailable) {
    return (
      <div className="mt-2 grid justify-items-start gap-2" data-testid="app-setup-unavailable">
        <p className="text-sm text-[color:var(--tx2)]" role="alert">{t('child.appSetup.unavailable')}</p>
        {onRetry ? (
          <button className="admin-button admin-button-secondary admin-button-compact" type="button"
            disabled={refreshing} onClick={(event) => { event.stopPropagation(); onRetry() }}>
            {t('child.appSetup.tryAgain')}
          </button>
        ) : null}
      </div>
    )
  }
  if (!card) return <Skeleton className="mt-2" label={t('child.appSetup.loading')} variant="detail" />
  // A failure a person can fix is said in words, with the fix beside it.
  const failure = isAppConnectionFailureCode(card.failureCode) ? card.failureCode : null
  const selectedApp = card.candidates.find((candidate) => candidate.catalogEntryId === card.selectedCatalogEntryId)
    ?? card.candidates[0]
  const app = selectedApp?.displayName ?? ''
  // One app leads: the one already chosen, else Nessie's own, else the agent's
  // first pick. The others wait behind a link until the person asks for them.
  const leadApp = card.candidates.find((candidate) => candidate.catalogEntryId === card.selectedCatalogEntryId)
    ?? card.candidates.find((candidate) => candidate.trust === 'made') ?? card.candidates[0]
  const otherApps = card.candidates.filter((candidate) => candidate !== leadApp)
  const shownApps = showOtherApps ? [...(leadApp ? [leadApp] : []), ...otherApps] : leadApp ? [leadApp] : []
  const signInApp = card.candidates.find((candidate) => candidate.catalogEntryId === signInFieldsFor)
  const refusedFields = card.status === 'needs_secret'
    ? connectionFieldErrorsFrom(secretRefusal, selectedApp?.connectionFields ?? [], app) : null
  const refusedClientFields = card.status === 'needs_client'
    ? connectionFieldErrorsFrom(clientRefusal, selectedApp?.connectionFields ?? [], app) : null
  const refusedSignInFields = signInApp
    ? connectionFieldErrorsFrom(beginRefusal, signInApp.connectionFields ?? [], signInApp.displayName) : null
  const detail = card.detail || (card.status === 'offered'
    // "For {agent} · {scope}" above and the agent's own sentence already say it.
    ? null
    : card.status === 'expired' ? t('child.appSetup.expiredDetail')
      // Waiting for the person: say what the form below asks for, not that something is updating.
      : card.status === 'needs_secret' ? t(selectedApp?.connectionFields?.length
        ? 'child.appSetup.needsKeyAndAddressDetail' : 'child.appSetup.needsKeyDetail', { app })
      : card.status === 'needs_client'
        ? ownClientInstructions(selectedApp?.catalogEntryId, card.serviceAccount, app)
        : card.status === 'failed' && failure === 'oauth_probe_failed' ? null
          : card.status === 'failed' && failure ? t('child.appSetup.failedFixableDetail')
            : card.status === 'failed' ? t('child.appSetup.failedDetail')
              : card.status === 'ready' ? t('child.appSetup.readyDetail', { name: card.agent.name })
                : t('child.appSetup.updatingDetail'))

  return (
    <section
      className="mt-2 rounded-xl border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] p-3"
      data-testid="app-setup-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-[color:var(--tx)]">{t(card.recovery ? 'child.appSetup.recoveryTitle' : 'child.appSetup.title')}</p>
          <p className="mt-0.5 text-xs text-[color:var(--tx3)]">{t('child.appSetup.forAgent', { name: card.agent.name, scope: card.scope?.label ?? t('child.appSetup.noScope') })}</p>
        </div>
        <Pill size="sm" tone={statusTone[card.status]}>{t(`child.appSetup.${statusKey[card.status]}`)}</Pill>
      </div>
      {detail ? <p className="mt-2 text-sm leading-5 text-[color:var(--tx2)]">{detail}</p> : null}
      {card.recovery ? (
        <p className="mt-2 text-sm text-[color:var(--tx2)]" data-testid="app-recovery-status">
          {card.recovery.resumedAt ? t('child.appSetup.resumed') : t('child.appSetup.pausedRoutines', {
            count: card.recovery.pausedRoutineCount,
            time: new Date(card.recovery.failedAt).toLocaleString(),
          })}
        </p>
      ) : null}
      {actionError && !refusedFields && !refusedSignInFields && !refusedClientFields ? <p className="mt-2 text-sm text-[color:var(--danger)]" role="alert">
        {t(card.recovery ? 'child.appSetup.actionFailed' : 'child.appSetup.failedDetail')}
      </p> : null}
      {failure ? <AppSetupFailureNote app={app} code={failure} /> : null}
      {/* A mismatch is fixed before trying again, so its value sits above the app's Try again. */}
      {card.redirectUri && card.status !== 'needs_client' && failure === 'oauth_redirect_mismatch'
        ? <AppRedirectUri value={card.redirectUri} />
        : null}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {shownApps.map((candidate) => (
          <div
            className="flex min-w-0 items-start gap-2 rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-2"
            key={candidate.catalogEntryId}
          >
            <AppIcon displayName={candidate.displayName} iconUrl={candidate.iconUrl} size="card" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[color:var(--tx)]">{candidate.displayName}</p>
              <p className="mt-0.5 line-clamp-2 text-xs leading-4 text-[color:var(--tx3)]">{candidate.shortDescription}</p>
              {/* This card is where the decision to connect is made, so it says how far
                  Nessie vouches for the app; an unreviewed one says what that means. An
                  API older than this bundle sends no trust, and then nothing is claimed. */}
              {candidate.trust ? (
                <div className="mt-1.5" data-testid="app-setup-trust">
                  <AppTrustBadge
                    describe={candidate.trust !== 'notReviewed'}
                    // Only a built-in app connects on an Integrations page.
                    origin={candidate.integrationPath ? 'builtIn' : 'catalogue'}
                    state={candidate.trust}
                  />
                  {candidate.trust === 'notReviewed' ? (
                    <p className="mt-1 text-[11px] leading-4 text-[color:var(--tx3)]">
                      {appTrustBadge('notReviewed').description}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <p className="mt-1 text-[11px] text-[color:var(--tx3)]">
                {candidate.authMethod === 'oauth2' ? t('child.appSetup.oauth') : candidate.authMethod === 'none' ? t('child.appSetup.noAuth') : t('child.appSetup.apiKey')}
                {candidate.capabilityCount === null ? '' : ` · ${t('child.appSetup.capabilities', { count: candidate.capabilityCount })}`}
              </p>
              {candidate.integrationPath && (card.action === 'begin' || card.action === 'reconnect')
                && onOpenIntegration ? (
                <>
                  <button
                    className="admin-button admin-button-primary admin-button-compact mt-2"
                    data-testid="app-setup-open-integration"
                    disabled={busy}
                    onClick={(event) => {
                      event.stopPropagation()
                      if (candidate.integrationPath) onOpenIntegration(candidate.integrationPath)
                    }}
                    type="button"
                  >
                    {t('child.appSetup.connect', { name: candidate.displayName })}
                  </button>
                  <p className="mt-1 text-[11px] leading-4 text-[color:var(--tx3)]">
                    {t('child.appSetup.connectsOnItsPage')}
                  </p>
                </>
              ) : (card.action === 'begin' || card.action === 'reconnect') && onConnect ? (
                <button
                  className="admin-button admin-button-primary admin-button-compact mt-2"
                  disabled={Boolean(connectingCatalogEntryId) || busy}
                  onClick={(event) => {
                    event.stopPropagation()
                    // A sign-in or a server at the customer's own address needs to know where first.
                    if ((candidate.authMethod === 'oauth2' || candidate.fieldsBeforeConnect)
                      && candidate.connectionFields?.length && card.action === 'begin') {
                      setSignInFieldsFor(candidate.catalogEntryId)
                    } else onConnect(candidate.catalogEntryId)
                  }}
                  type="button"
                >
                  {connectingCatalogEntryId === candidate.catalogEntryId
                    ? t('child.appSetup.starting')
                    : failure ? t('child.appSetup.tryAgain')
                      : t(card.action === 'reconnect' ? 'child.appSetup.reconnect' : 'child.appSetup.connect', { name: candidate.displayName })}
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {otherApps.length > 0 && !showOtherApps ? (
        <button
          className="mt-2 text-[color:var(--accent)] hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
          data-testid="app-setup-other-apps"
          onClick={(event) => { event.stopPropagation(); setShowOtherApps(true) }}
          type="button"
        >
          {/* A button inherits the body font, so the smaller size sits on the label. */}
          <span className="text-xs font-semibold">{t('child.appSetup.otherApps')}</span>
        </button>
      ) : null}
      {signInApp && onConnect && card.action === 'begin' ? (
        <AppSetupSignInFields
          appName={signInApp.displayName}
          fields={signInApp.connectionFields ?? []}
          onChange={(key, value) => setFieldValues((current) => ({ ...current, [key]: value }))}
          onSubmit={(values) => onConnect(signInApp.catalogEntryId, values)}
          pending={Boolean(connectingCatalogEntryId) || busy}
          refusedFields={refusedSignInFields}
          values={fieldValues}
        />
      ) : null}
      {/* What the app needs from the person comes after the app it is for. */}
      {card.status === 'needs_client' && card.redirectUri ? <AppRedirectUri value={card.redirectUri} /> : null}
      {card.status === 'needs_client' && onClient ? (
        <AppOwnClientForm agentName={card.agent.name} appName={app}
          connectionFields={selectedApp?.connectionFields ?? []} initialFieldValues={fieldValues}
          onSubmit={onClient} pending={busy} refusedFields={refusedClientFields} />
      ) : null}
      {card.status === 'selecting_resources' && onResource && (card.resources?.length ?? 0) > 0 ? (
        <AppSetupResources
          agentName={card.agent.name}
          onChoose={onResource}
          pending={busy}
          resources={card.resources ?? []}
        />
      ) : null}
      {card.action === 'resume' && onResume ? (
        <button type="button" className="admin-button admin-button-primary mt-3" disabled={busy}
          onClick={(event) => { event.stopPropagation(); onResume() }}>
          {t(actionPending ? 'child.appSetup.resuming' : 'child.appSetup.resume')}
        </button>
      ) : null}
      {card.status === 'needs_secret' && onSecret ? (
        <>
          {selectedApp?.catalogEntryId === ODOO_CATALOG_ID ? <AppConnectionGuide appSlug="odoo" /> : null}
          <AppSetupKeyForm appName={app} fields={selectedApp?.connectionFields ?? []} onSubmit={onSecret}
            initialValues={selectedApp?.fieldsBeforeConnect ? fieldValues : undefined}
            pending={busy} refusedFields={refusedFields} />
        </>
      ) : null}
      {blockedAuthorizationUrl ? (
        <div
          className="mt-3 rounded-lg border border-[color:var(--warning-border)] bg-[color:var(--warning-soft)] p-3 text-sm text-[color:var(--warning-text)]"
          data-testid="app-setup-popup-blocked"
          role="alert"
        >
          <p>{t('child.appSetup.popupBlocked')}</p>
          <a
            className="admin-button admin-button-secondary admin-button-compact mt-2"
            href={blockedAuthorizationUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {t('child.appSetup.openSignIn')}
          </a>
        </div>
      ) : null}
      {card.status === 'awaiting_grant' ? (
        <Link
          className="admin-button admin-button-secondary admin-button-compact mt-3"
          to="/admin/apps"
        >
          {t('child.appSetup.manageAccess')}
        </Link>
      ) : null}
      {card.status === 'failed' && card.failureCode && !failure ? (
        <details className="mt-3 text-xs text-[color:var(--tx3)]">
          <summary className="cursor-pointer">{t('child.appSetup.connectionDetails')}</summary>
          <p className="mt-1 break-words">{card.failureCode}</p>
        </details>
      ) : null}
    </section>
  )
}
