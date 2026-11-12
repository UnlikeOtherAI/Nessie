import { AppSecretForm } from '../apps/AppSecretForm'
import { AppAuthorizationLink } from '../apps/AppAuthorizationLink'
import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import { AppSetupCardSchema, isAppConnectionFailureCode, type AppSetupCardPresenter } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import {
  useAppConnectionRequestCard,
  useBeginAppConnectionRequest,
  useAppConnectionRecoveryAction,
  useChooseAppConnectionResource,
  useSubmitAppConnectionClient,
} from '../../../facades/app-connection-requests/hooks'
import { createAppConnectAuthorizationLauncher } from '../../../facades/apps/connect-hooks'
import { AppIcon } from '../apps/AppIcon'
import { Pill, type PillTone } from '../../primitives/Pill'
import {
  AppSetupFailureNote,
  AppSetupOwnAppForm,
  AppSetupRedirectUri,
  AppSetupResources,
} from './AppSetupOwnApp'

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
  const [beginFailed, setBeginFailed] = useState(false)
  const [secretFailed, setSecretFailed] = useState(false)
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

  const connect = (catalogEntryId: string) => {
    if (!requestId) return
    setBlockedAuthorizationUrl(null)
    setBeginFailed(false)
    begin.mutate({ catalogEntryId, requestId }, {
      onError: () => setBeginFailed(true), onSuccess: openSignIn, onSettled: () => begin.reset(),
    })
  }

  return (
    <AppSetupCardView
      card={request.data}
      connectingCatalogEntryId={begin.isPending ? begin.variables?.catalogEntryId : undefined}
      onConnect={connect}
      actionPending={recoveryAction.isPending || submitClient.isPending || chooseResource.isPending}
      actionError={
        beginFailed || recoveryAction.isError || secretFailed || submitClient.isError || chooseResource.isError
      }
      onClient={(client) => {
        if (!requestId) return
        setBlockedAuthorizationUrl(null)
        // Saving the client starts the sign-in; the secret is dropped from
        // the mutation as soon as it settles.
        submitClient.mutate({ ...client, requestId }, { onSettled: () => submitClient.reset(), onSuccess: openSignIn })
      }}
      onResource={(resourceId) => requestId && chooseResource.mutate({ requestId, resourceId })}
      onCancel={() => {
        setBlockedAuthorizationUrl(null)
        if (requestId) recoveryAction.mutate({ requestId, action: 'cancel' })
      }}
      onRetry={() => {
        setBlockedAuthorizationUrl(null)
        const catalogEntryId = request.data?.selectedCatalogEntryId
        if (requestId && catalogEntryId) recoveryAction.mutate({ requestId, action: 'retry' }, {
          onSuccess: () => connect(catalogEntryId),
        })
      }}
      onResume={() => requestId && recoveryAction.mutate({ requestId, action: 'resume' })}
      onSecret={(secret) => {
        setSecretFailed(false)
        if (requestId) recoveryAction.mutate({ requestId, action: 'secret', secret },
          { onError: () => setSecretFailed(true), onSettled: () => recoveryAction.reset() })
      }}
      requestId={requestId}
      unavailable={request.isError}
      blockedAuthorizationUrl={request.data?.status === 'connecting' ? blockedAuthorizationUrl : null}
    />
  )
}

export const AppSetupCardView = ({
  card,
  actionPending, actionError, onClient, onResource, onResume, onSecret, onCancel, onRetry,
  blockedAuthorizationUrl,
  connectingCatalogEntryId,
  onConnect,
  requestId,
  unavailable,
}: {
  card: AppSetupCardPresenter | undefined
  actionPending?: boolean
  actionError?: boolean
  onClient?: (client: { clientId: string; clientSecret: string }) => void
  onResource?: (resourceId: string) => void
  onCancel?: () => void
  onRetry?: () => void
  onResume?: () => void
  onSecret?: (secret: string) => void
  blockedAuthorizationUrl?: string | null
  connectingCatalogEntryId?: string
  onConnect?: (catalogEntryId: string) => void
  requestId?: string
  unavailable: boolean
}) => {
  const { t } = useTranslation('channels')
  const { t: commonT } = useTranslation('common')
  useTranscriptRowRetention(Boolean(actionPending))
  if (!requestId) return null
  if (unavailable) {
    return (
      <div className="mt-2 text-xs text-[color:var(--tx3)]" data-testid="app-setup-unavailable">
        {t('child.appSetup.unavailable')}
      </div>
    )
  }
  if (!card) return <div className="mt-2 text-xs text-[color:var(--tx3)]">{t('child.appSetup.loading')}</div>
  // A failure a person can fix is said in words, with the fix beside it.
  const failure = isAppConnectionFailureCode(card.failureCode) ? card.failureCode : null
  const app = (card.candidates.find((candidate) => candidate.catalogEntryId === card.selectedCatalogEntryId)
    ?? card.candidates[0])?.displayName ?? ''
  const detail = card.detail || (card.status === 'offered'
    ? t('child.appSetup.offeredDetail', { name: card.agent.name, scope: card.scope ? t(`child.appSetup.scope.${card.scope.scopeType}`) : t('child.appSetup.noScope') })
    : card.status === 'expired' ? t('child.appSetup.expiredDetail')
      : card.status === 'needs_client' ? t('child.appSetup.needsOwnAppDetail', { app })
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
          <p className="mt-0.5 text-xs text-[color:var(--tx3)]">{t('child.appSetup.forAgent', { name: card.agent.name, scope: card.scope ? t(`child.appSetup.scope.${card.scope.scopeType}`) : t('child.appSetup.noScope') })}</p>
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
      {actionError ? <p className="mt-2 text-sm text-[color:var(--danger)]" role="alert">
        {t(card.recovery ? 'child.appSetup.actionFailed' : 'child.appSetup.failedDetail')}
      </p> : null}
      {failure ? <AppSetupFailureNote app={app} code={failure} /> : null}
      {/* A mismatch is fixed before trying again, so its value sits above the app's Try again. */}
      {card.redirectUri && card.status !== 'needs_client' && failure === 'oauth_redirect_mismatch'
        ? <AppSetupRedirectUri value={card.redirectUri} />
        : null}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {card.candidates.filter(candidate => !card.selectedCatalogEntryId
          || candidate.catalogEntryId === card.selectedCatalogEntryId).map((candidate) => (
          <div
            className="flex min-w-0 items-start gap-2 rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-2"
            key={candidate.catalogEntryId}
          >
            <AppIcon displayName={candidate.displayName} iconUrl={candidate.iconUrl} size="card" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[color:var(--tx)]">{candidate.displayName}</p>
              <p className="mt-0.5 line-clamp-2 text-xs leading-4 text-[color:var(--tx3)]">{candidate.shortDescription}</p>
              <p className="mt-1 text-[11px] text-[color:var(--tx3)]">
                {candidate.authMethod === 'oauth2' ? t('child.appSetup.oauth') : candidate.authMethod === 'none' ? t('child.appSetup.noAuth') : t('child.appSetup.apiKey')}
                {candidate.capabilityCount === null ? '' : ` · ${t('child.appSetup.capabilities', { count: candidate.capabilityCount })}`}
              </p>
              {(card.action === 'begin' || card.action === 'reconnect') && onConnect ? (
                <button
                  className="admin-button admin-button-primary admin-button-compact mt-2"
                  disabled={Boolean(connectingCatalogEntryId) || actionPending}
                  onClick={(event) => {
                    event.stopPropagation()
                    onConnect(candidate.catalogEntryId)
                  }}
                  type="button"
                >
                  {connectingCatalogEntryId === candidate.catalogEntryId
                    ? t('child.appSetup.starting')
                    : failure ? t('child.appSetup.tryAgain')
                      : candidate.authMethod === 'oauth2' ? t('child.appSetup.signIn')
                        : t(card.action === 'reconnect' ? 'child.appSetup.reconnect' : 'child.appSetup.connect', { name: candidate.displayName })}
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {/* What the app needs from the person comes after the app it is for. */}
      {card.status === 'needs_client' && card.redirectUri ? <AppSetupRedirectUri value={card.redirectUri} /> : null}
      {card.status === 'needs_client' && onClient ? (
        <AppSetupOwnAppForm agentName={card.agent.name} onSubmit={onClient} pending={Boolean(actionPending)} />
      ) : null}
      {card.status === 'selecting_resources' && onResource && (card.resources?.length ?? 0) > 0 ? (
        <AppSetupResources
          agentName={card.agent.name}
          onChoose={onResource}
          pending={Boolean(actionPending)}
          resources={card.resources ?? []}
        />
      ) : null}
      {card.action === 'resume' && onResume ? (
        <button type="button" className="admin-button admin-button-primary mt-3" disabled={actionPending}
          onClick={(event) => { event.stopPropagation(); onResume() }}>
          {t(actionPending ? 'child.appSetup.resuming' : 'child.appSetup.resume')}
        </button>
      ) : null}
      {card.status === 'needs_secret' && onSecret ? (
        <div className="mt-3"><AppSecretForm pending={Boolean(actionPending)} onSubmit={onSecret} /></div>
      ) : null}
      {blockedAuthorizationUrl ? (
        <div
          className="mt-3 rounded-lg border border-[color:var(--warning-border)] bg-[color:var(--warning-soft)] p-3 text-sm text-[color:var(--warning-text)]"
          data-testid="app-setup-popup-blocked"
          role="alert"
        >
          <p>{t('child.appSetup.popupBlocked')}</p>
          <AppAuthorizationLink url={blockedAuthorizationUrl} />
        </div>
      ) : null}
      {card.status === 'connecting' && onRetry ? <button type="button"
        className="admin-button admin-button-secondary mt-3" disabled={actionPending || Boolean(connectingCatalogEntryId)}
        onClick={event => { event.stopPropagation(); onRetry() }}>{t('child.appSetup.tryAgain')}</button> : null}
      {!['ready', 'awaiting_grant', 'cancelled', 'superseded'].includes(card.status) && onCancel ? <button type="button"
        className="admin-button admin-button-secondary mt-3" disabled={actionPending || Boolean(connectingCatalogEntryId)}
        onClick={event => { event.stopPropagation(); onCancel() }}>{commonT('cancel')}</button> : null}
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
