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
import { AppSecretDialog } from './AppSecretDialog'
import { ConnectProgress } from './ConnectProgress'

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
    setSecretConnectionId(null)
    onClose()
  }

  const { phase } = connect.state
  const publisher = connectPublisherLine(app)
  const expectationFromCatalogue = connectAuthExpectation(app)
  const authExpectation =
    phase === 'awaiting_authorization' || connect.state.requiresAuthorization
      ? `You will be asked to sign in with ${app.displayName}.`
      : phase === 'needs_secret'
        ? null // ConnectProgress says this in full, with the way to the key.
        : phase === 'connected' && !connect.state.requiresAuthorization
          ? 'No sign-in was needed.'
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
            ? `Reconnect ${app.displayName}`
            : phase === 'idle'
              ? `Review connection to ${app.displayName}`
              : `Connect ${app.displayName}`
        }
      >
        {phase === 'idle' && !reconnectConnection ? (
          <div className="grid gap-4" data-testid="app-connect-review">
            <p className="text-sm text-[color:var(--tx2)]">
              Review how this app connects before Nessie creates an account for it.
            </p>
            <div className="rounded-[var(--radius-md)] border border-[color:var(--sep)] bg-[color:var(--panel-soft)] p-3">
              <KeyValueList
                items={[
                  {
                    label: 'Authentication',
                    value: (
                      <span className="grid gap-0.5">
                        <span className="font-medium text-[color:var(--tx)]">{connectAuthType(app)}</span>
                        <span className="text-[color:var(--tx2)]">{expectationFromCatalogue}</span>
                      </span>
                    ),
                  },
                  {
                    label: 'Who can use it',
                    value: (
                      <span className="grid gap-3 text-[color:var(--tx2)]">
                        <TabBar
                          ariaLabel="Choose who this app connection is for"
                          items={[
                            { label: 'Just you', testId: 'app-connect-scope-user', value: 'user' },
                            { label: 'A channel', testId: 'app-connect-scope-channel', value: 'channel' },
                            { label: 'A project', testId: 'app-connect-scope-project', value: 'project' },
                          ]}
                          menuLayer="modal"
                          onChange={setScopeChoice}
                          role="radiogroup"
                          size="sm"
                          value={scopeChoice}
                        />
                        {scopeChoice === 'channel' ? (
                          <label className="grid gap-1.5 text-sm font-medium text-[color:var(--tx)]" htmlFor="app-connect-channel">
                            Channel
                            <select
                              aria-describedby="app-connect-channel-scope-copy"
                              className="admin-input"
                              data-testid="app-connect-channel-picker"
                              disabled={channels.isPending || channels.isError}
                              id="app-connect-channel"
                              onChange={(event) => setChannelId(event.target.value)}
                              value={channelId}
                            >
                              <option value="">
                                {channels.isPending
                                  ? 'Loading channels…'
                                  : channels.isError
                                    ? 'Channels could not be loaded'
                                    : 'Choose a channel'}
                              </option>
                              {(channels.data ?? []).map((channel) => (
                                <option key={channel.id} value={channel.id}>
                                  {channel.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : null}
                        {scopeChoice === 'project' ? (
                          <label className="grid gap-1.5 text-sm font-medium text-[color:var(--tx)]" htmlFor="app-connect-project">
                            Project
                            <select
                              aria-describedby="app-connect-scope-copy"
                              className="admin-input"
                              data-testid="app-connect-project-picker"
                              disabled={projects.isPending || projects.isError}
                              id="app-connect-project"
                              onChange={(event) => setProjectId(event.target.value)}
                              value={projectId}
                            >
                              <option value="">
                                {projects.isPending
                                  ? 'Loading projects…'
                                  : projects.isError
                                    ? 'Projects could not be loaded'
                                    : 'Choose a project'}
                              </option>
                              {(projects.data ?? []).map((project) => (
                                <option key={project.id} value={project.id}>{project.name}</option>
                              ))}
                            </select>
                          </label>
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
                Cancel
              </button>
              <button
                className="admin-button admin-button-primary"
                data-testid="app-connect-confirm"
                disabled={!scope}
                onClick={() => {
                  if (scope) connect.connect(scope)
                }}
                ref={confirmRef}
                type="button"
              >
                Connect {app.displayName}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid gap-4">
            <p className="text-sm text-[color:var(--tx2)]">
              {phase === 'idle' || phase === 'probing'
                ? `Starting the sign-in for ${app.displayName}.`
                : phase === 'connected'
                ? `${app.displayName} is connected. It is ready to use.`
                : phase === 'needs_secret'
                  ? `${app.displayName} needs an API key to finish connecting.`
                  : authExpectation}
            </p>
            <ConnectProgress
              appName={app.displayName}
              onAddSecret={setSecretConnectionId}
              onDismiss={connect.dismiss}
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
                  Done
                </button>
              </div>
            ) : null}
          </div>
        )}
      </Dialog>
      <AppSecretDialog
        canShare={canShareAppConnectionKey(app.authMethod, scopeChoice)}
        connectionId={secretConnectionId}
        onClose={() => setSecretConnectionId(null)}
        onSaved={() => {
          connect.retry()
        }}
      />
    </>
  )
}
