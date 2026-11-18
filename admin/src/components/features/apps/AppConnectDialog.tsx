import { SkeletonBlock } from '../../primitives/Skeleton'
import { useEffect, useRef, useState } from 'react'
import type { AppConnectionSummaryRecord, AppSummaryRecord } from '@nessie/schemas'

import { useAppConnectFlow } from '../../../facades/apps/connect-hooks'
import { useChannels } from '../../../facades/channels/hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { TabBar } from '../../primitives/TabBar'
import { Dialog } from '../../shared/Dialog'
import { KeyValueList } from '../../shared/KeyValueList'
import {
  connectAuthExpectation,
  connectAuthType,
  connectPublisherLine,
} from './app-connect-copy'
import {
  appConnectScopeCopy,
  buildAppConnectScope,
  canShareAppConnectionKey,
  type AppConnectScopeChoice,
} from './app-connect-scope'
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
 * to one channel or project they can access.
 */

type AppConnectDialogProps = {
  app: AppSummaryRecord
  /** The audience the review opens on — the app page's Connect tab names one. */
  initialScope?: AppConnectScopeChoice
  onClose: () => void
  open: boolean
  /** An existing row to reauthorize through the same progress surface. */
  reconnectConnection?: AppConnectionSummaryRecord | null
}

export const AppConnectDialog = ({
  app,
  initialScope = 'user',
  onClose,
  open,
  reconnectConnection = null,
}: AppConnectDialogProps) => {
  const connect = useAppConnectFlow({ slug: app.slug ?? app.id })
  const confirmRef = useRef<HTMLButtonElement>(null)
  const [secretConnectionId, setSecretConnectionId] = useState<string | null>(null)
  // Deliberately NOT a `useTabParam` host (docs/navigation/overview.md §1, "Tab
  // hosts"): this strip is a field of a form inside a modal, not a section of
  // a screen. Its value is answered once and submitted, so putting it in the
  // URL would outlive the dialog, survive its cancellation and collide with
  // the tab of whatever page the dialog was opened from.
  const [scopeChoice, setScopeChoice] = useState<AppConnectScopeChoice>(initialScope)
  // Each opening starts on the audience its doorway asked for.
  useEffect(() => {
    if (open) setScopeChoice(initialScope)
  }, [initialScope, open])
  // An app that signs in at the customer's own address (Zendesk) asks where
  // before the sign-in opens, and so does a remote MCP server whose address the
  // fields build (`fieldsBeforeConnect`); a key-based app asks in the key dialog.
  const signInFields = app.authMethod === 'oauth2' || app.fieldsBeforeConnect ? app.connectionFields ?? [] : []
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [channelId, setChannelId] = useState('')
  const [projectId, setProjectId] = useState('')
  const channels = useChannels({ enabled: open && scopeChoice === 'channel' })
  const projects = useProjects(open && scopeChoice === 'project')
  const selectedChannel = channels.data?.find((channel) => channel.id === channelId)
  const selectedProject = projects.data?.find((project) => project.id === projectId)
  const scope = scopeChoice === 'project' && !selectedProject
    ? null
    : buildAppConnectScope(scopeChoice, scopeChoice === 'channel' ? channelId : projectId)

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
    setScopeChoice('user')
    setChannelId('')
    setProjectId('')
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
        description={publisher ?? undefined}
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
                    value: (
                      <span className="grid gap-3 text-[color:var(--tx2)]">
                        <TabBar
                          ariaLabel={appText('connect.chooseAudience')}
                          items={[
                            { label: appText('connect.justYou'), testId: 'app-connect-scope-user', value: 'user' },
                            { label: appText('connect.channel'), testId: 'app-connect-scope-channel', value: 'channel' },
                            { label: appText('connect.project'), testId: 'app-connect-scope-project', value: 'project' },
                          ]}
                          menuLayer="modal"
                          onChange={setScopeChoice}
                          role="radiogroup"
                          size="sm"
                          value={scopeChoice}
                        />
                        {scopeChoice === 'channel' ? (
                          <div className="grid gap-1.5 text-sm font-medium text-[color:var(--tx)]">
                            <label htmlFor="app-connect-channel">{appText('connect.channel')}</label>
                            {channels.isPending ? (
                              <div aria-label={appText('connect.channelLoading')} role="status">
                                <SkeletonBlock className="h-11 w-full" />
                              </div>
                            ) : (
                            <select
                              aria-describedby="app-connect-channel-scope-copy"
                              className="admin-input"
                              data-testid="app-connect-channel-picker"
                              disabled={channels.isError}
                              id="app-connect-channel"
                              onChange={(event) => setChannelId(event.target.value)}
                              value={channelId}
                            >
                              <option value="">
                                {channels.isError ? appText('connect.channelError') : appText('connect.chooseChannel')}
                              </option>
                              {(channels.data ?? []).map((channel) => (
                                <option key={channel.id} value={channel.id}>
                                  {channel.label}
                                </option>
                              ))}
                            </select>
                            )}
                          </div>
                        ) : null}
                        {scopeChoice === 'project' ? (
                          <div className="grid gap-1.5 text-sm font-medium text-[color:var(--tx)]">
                            <label htmlFor="app-connect-project">{appText('connect.project')}</label>
                            {projects.isPending ? (
                              <div aria-label={appText('connect.projectLoading')} role="status">
                                <SkeletonBlock className="h-11 w-full" />
                              </div>
                            ) : (
                            <select
                              aria-describedby="app-connect-scope-copy"
                              className="admin-input"
                              data-testid="app-connect-project-picker"
                              disabled={projects.isError}
                              id="app-connect-project"
                              onChange={(event) => setProjectId(event.target.value)}
                              value={projectId}
                            >
                              <option value="">
                                {projects.isError ? appText('connect.projectError') : appText('connect.chooseProject')}
                              </option>
                              {(projects.data ?? []).map((project) => (
                                <option key={project.id} value={project.id}>{project.name}</option>
                              ))}
                            </select>
                            )}
                          </div>
                        ) : null}
                        <span data-testid="app-connect-scope-copy" id="app-connect-scope-copy">
                          {appConnectScopeCopy(
                            scopeChoice,
                            scopeChoice === 'channel' ? selectedChannel?.label : selectedProject?.name,
                          )}
                        </span>
                      </span>
                    ),
                  },
                ]}
                layout="grid"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button className="admin-button admin-button-secondary" onClick={handleClose} type="button">
                {appText('connect.cancel')}
              </button>
              <button
                className="admin-button admin-button-primary"
                data-testid="app-connect-confirm"
                disabled={!scope}
                onClick={() => {
                  if (!scope) return
                  const checked = checkConnectionFields(signInFields, fieldValues, app.displayName)
                  setFieldErrors(checked.errors)
                  if (Object.keys(checked.errors).length) return
                  connect.connect(signInFields.length ? { ...scope, connectionFields: { ...checked.values } } : scope)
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
                    ? appText(connect.state.serviceAccount ? 'ownClient.serviceAccountDetail' : 'ownClient.detail',
                      { app: app.displayName })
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
              onDismiss={connect.dismiss}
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
        canShare={canShareAppConnectionKey(app.authMethod, scopeChoice)}
        connectionId={secretConnectionId}
        // The address the connection was made with is asked again beside the key, already filled.
        initialFieldValues={app.fieldsBeforeConnect ? fieldValues : undefined}
        onClose={() => setSecretConnectionId(null)}
        onSaved={() => {
          connect.retry()
        }}
      />
    </>
  )
}
