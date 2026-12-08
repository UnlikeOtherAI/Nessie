import { SHOPIFY_ADMIN_CATALOG_ID } from '@nessie/schemas'
import { AppAudienceField, audienceDraft, audienceReady } from './AppAudienceField'
import { useEffect, useRef, useState } from 'react'
import type { AppConnectionSummaryRecord, AppSummaryRecord } from '@nessie/schemas'

import { useAppConnectFlow } from '../../../facades/apps/connect-hooks'
import { Dialog } from '../../shared/Dialog'
import { KeyValueList } from '../../shared/KeyValueList'
import {
  connectAuthExpectation,
  connectAuthType,
  connectPublisherLine, ownClientInstructions,
} from './app-connect-copy'
import {
  canShareAppConnectionKey,
  type AppConnectScopeChoice,
} from './app-connect-scope'
import { MandatoryAppSettings } from './MandatoryAppSettings'
import { AppIcon } from './AppIcon'
import { AppConnectionGuide } from './AppConnectionGuide'
import { AppSecretDialog } from './AppSecretDialog'
import { ConnectionFieldInputs } from './ConnectionFieldInputs'
import { AppOwnClientForm, AppRedirectUri } from './AppOwnClientForm'
import { checkConnectionFields } from './connection-field-copy'
import { ConnectProgress } from './ConnectProgress'
import { appText } from '../../../i18n/apps'

/**
 * Connecting an app, without leaving the Apps page.
 *
 * The person reviews its authentication and audience first, then confirmation
 * starts `useAppConnectFlow`: the step list while probing, the provider's
 * sign-in window, and the app-owned encrypted key dialog when needed. Personal
 * scope is the default; a person may deliberately bind a separate connection
 * to a team, channel or project they can access.
 */

type AppConnectDialogProps = {
  app: AppSummaryRecord
  /** The audience the review opens on — the app page's Connect tab names one. */
  initialScope?: AppConnectScopeChoice
  personalOnly?: boolean
  onClose: () => void
  open: boolean
  /** An existing row to reauthorize through the same progress surface. */
  reconnectConnection?: AppConnectionSummaryRecord | null
}

export const AppConnectDialog = ({
  app,
  initialScope = 'user',
  personalOnly: personalRequired = false,
  onClose,
  open,
  reconnectConnection = null,
}: AppConnectDialogProps) => {
  const personalOnly = personalRequired || app.id === SHOPIFY_ADMIN_CATALOG_ID
  const connect = useAppConnectFlow({ slug: app.slug ?? app.id })
  const confirmRef = useRef<HTMLButtonElement>(null)
  const [secretConnectionId, setSecretConnectionId] = useState<string | null>(null)
  // Deliberately NOT a `useTabParam` host (docs/navigation/overview.md §1, "Tab
  // hosts"): this strip is a field of a form inside a modal, not a section of
  // a screen. Its value is answered once and submitted, so putting it in the
  // URL would outlive the dialog, survive its cancellation and collide with
  // the tab of whatever page the dialog was opened from.
  const [chosenAudience, setAudience] = useState(() => audienceDraft(initialScope))
  // A requirement assigns a personal connection to each member, regardless of the assigning admin's scope.
  const audience = personalOnly ? audienceDraft('user') : chosenAudience
  const customId = useRef<string | null>(null)
  const scopeChoice = audience.choice
  const effectiveSecretScope: AppConnectScopeChoice = reconnectConnection
    ? (reconnectConnection.scopeType === 'system' || reconnectConnection.scopeType === 'organization'
        ? 'team'
        : reconnectConnection.scopeType)
    : scopeChoice
  // Each opening starts on the audience its doorway asked for.
  useEffect(() => {
    if (open) setAudience(audienceDraft(initialScope))
  }, [initialScope, open])
  // An app that signs in at the customer's own address (Zendesk) asks where
  // before the sign-in opens, and so does a remote MCP server whose address the
  // fields build (`fieldsBeforeConnect`); a key-based app asks in the key dialog.
  const signInFields = app.authMethod === 'oauth2' || app.fieldsBeforeConnect ? app.connectionFields ?? [] : []
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  const [accountLabel, setAccountLabel] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  useEffect(() => {
    if (open && reconnectConnection && connect.state.phase === 'idle') {
      connect.reconnect(reconnectConnection.id)
    }
  }, [connect, open, reconnectConnection])

  // Closing mid-flow abandons it: the OAuth window is closed and the pending
  // marker forgotten, so the page does not resume a sign-in nobody is looking
  // at. Closing *after* a success keeps the result — the query is already
  // invalidated and the card flips to Connected on its own.
  const handleClose = () => {
    connect.dismiss()
    setAudience(audienceDraft())
    customId.current = null
    setAccountLabel('')
    setFieldValues({})
    setFieldErrors({})
    setSecretConnectionId(null)
    onClose()
  }

  const { phase } = connect.state
  const publisher = connectPublisherLine(app)
  const expectationFromCatalogue = connectAuthExpectation(app)
  const authExpectation =
    phase === 'awaiting_authorization' || connect.state.requiresAuthorization
      ? appText('connect.signInAsked', { name: app.displayName })
      : phase === 'needs_secret'
        ? null // ConnectProgress says this in full, with the way to the key.
        : phase === 'connected' && !connect.state.requiresAuthorization
          ? appText('connect.noSignIn')
          : expectationFromCatalogue

  return (
    <>
      <Dialog
        description={app.iconUrl ? (
          <span className="flex items-center gap-2">
            <span aria-hidden="true"><AppIcon displayName={app.displayName} iconUrl={app.iconUrl} size="badge" /></span>
            {publisher}
          </span>
        ) : publisher ?? undefined}
        dismissDisabled={phase === 'probing' || phase === 'verifying'}
        initialFocusRef={phase === 'idle' ? confirmRef : undefined}
        onClose={handleClose}
        open={open}
        title={
          reconnectConnection
            ? appText('connect.reconnectTitle', { name: app.displayName })
            : phase === 'idle'
              ? appText('connect.reviewTitle', { name: app.displayName })
              : appText('connect.connectTitle', { name: app.displayName })
        }
      >
        {phase === 'idle' && !reconnectConnection ? (
          <div className="grid gap-4" data-testid="app-connect-review">
            <AppConnectionGuide appSlug={app.slug} />
            <p className="text-sm text-[color:var(--tx2)]">
              {appText('connect.review')}
            </p>
            <label className="grid gap-1 text-sm font-medium">
              {appText('nativeTools.account')}
              <input
                className="admin-input"
                data-testid="app-connect-account-label"
                maxLength={80}
                onChange={event => setAccountLabel(event.target.value)}
                value={accountLabel}
              />
            </label>
            {signInFields.length ? (
              <div className="grid gap-4" data-testid="app-connect-fields">
                <ConnectionFieldInputs
                  appName={app.displayName}
                  errors={fieldErrors}
                  fields={signInFields}
                  onChange={(key, value) => {
                    setFieldValues((current) => ({ ...current, [key]: value }))
                    setFieldErrors((current) => Object.fromEntries(
                      Object.entries(current).filter(([name]) => name !== key)))
                  }}
                  values={fieldValues}
                />
              </div>
            ) : null}
            <div className="rounded-[var(--radius-md)] border border-[color:var(--sep)] bg-[color:var(--panel-soft)] p-3">
              <KeyValueList
                items={[
                  {
                    label: appText('connect.authentication'),
                    value: (
                      <span className="grid gap-0.5">
                        <span className="font-medium text-[color:var(--tx)]">{connectAuthType(app)}</span>
                        <span className="text-[color:var(--tx2)]">{expectationFromCatalogue}</span>
                      </span>
                    ),
                  },
                  {
                    label: appText('connect.audience'),
                    value: personalOnly ? appText('connect.justYou') : <AppAudienceField value={audience} onChange={setAudience} />,
                  },
                ]}
                layout="grid"
              />
            </div>
            {!personalOnly && scopeChoice === 'user' && <MandatoryAppSettings appId={app.id} />}
            <div className="flex justify-end gap-2">
              <button className="admin-button admin-button-secondary" onClick={handleClose} type="button">
                {appText('connect.cancel')}
              </button>
              <button
                className="admin-button admin-button-primary"
                data-testid="app-connect-confirm"
                disabled={!audienceReady(audience)}
                onClick={() => {
                  if (!audienceReady(audience)) return
                  const checked = checkConnectionFields(signInFields, fieldValues, app.displayName)
                  setFieldErrors(checked.errors)
                  if (Object.keys(checked.errors).length) return
                  connect.connect({
                    scopeType: scopeChoice,
                    ...(scopeChoice === 'custom' ? { scopeId: customId.current ??= crypto.randomUUID(), customAudience: audience.recipients }
                      : audience.scopeId ? { scopeId: audience.scopeId } : {}),
                    ...(accountLabel.trim() ? { accountLabel: accountLabel.trim() } : {}),
                    ...(signInFields.length ? { connectionFields: checked.values } : {}),
                  })
                }}
                ref={confirmRef}
                type="button"
              >
                {appText('connect.connectTitle', { name: app.displayName })}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid gap-4">
            <p className="text-sm text-[color:var(--tx2)]">
              {phase === 'idle' || phase === 'probing'
                ? appText('connect.startingSignIn', { name: app.displayName })
                : phase === 'connected'
                ? appText('connect.readyToUse', { name: app.displayName })
                : phase === 'needs_secret'
                  ? appText('connect.keyRequired', { name: app.displayName })
                  : phase === 'needs_client'
                    ? ownClientInstructions(app.id, connect.state.serviceAccount, app.displayName)
                    : authExpectation}
            </p>
            {phase === 'needs_client' ? (
              <div data-testid="app-connect-own-client">
                {connect.state.redirectUri ? <AppRedirectUri value={connect.state.redirectUri} /> : null}
                {/* The same form as the chat card; the address already typed is filled in. */}
                <AppOwnClientForm
                  appName={app.displayName}
                  connectionFields={app.connectionFields ?? []}
                  initialFieldValues={fieldValues}
                  onSubmit={(client) => connect.submitClient(client)}
                  pending={false}
                />
              </div>
            ) : null}
            <ConnectProgress
              appName={app.displayName}
              onAddSecret={setSecretConnectionId}
              onDismiss={reconnectConnection ? handleClose : () => {
                customId.current = null
                connect.dismiss()
              }}
              onFollowAuthorization={connect.followAuthorizationLink}
              onReopenAuthorization={connect.reopenAuthorization}
              onRetry={connect.retry}
              state={connect.state}
            />
            {phase === 'connected' ? (
              <div className="flex justify-end">
                <button
                  className="admin-button admin-button-primary admin-button-compact"
                  onClick={handleClose}
                  type="button"
                >
                  {appText('connect.done')}
                </button>
              </div>
            ) : null}
          </div>
        )}
      </Dialog>
      <AppSecretDialog
        app={app}
        canShare={(!reconnectConnection || reconnectConnection.canDisconnect)
          && canShareAppConnectionKey(app.authMethod, effectiveSecretScope)}
        connectionId={secretConnectionId}
        // The address the connection was made with is asked again beside the key, already filled.
        initialFieldValues={app.fieldsBeforeConnect ? fieldValues : undefined}
        onClose={() => setSecretConnectionId(null)}
        onSaved={(savedConnectionId) => {
          connect.verifyConnection(savedConnectionId)
        }}
      />
    </>
  )
}
