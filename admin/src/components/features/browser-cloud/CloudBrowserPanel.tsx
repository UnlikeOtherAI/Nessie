import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { CloudBrowserConnectionRecord, CloudBrowserScope } from '../../../lib/api-client'
import { useIsOwner } from '../../../facades/auth/hooks'
import {
  useCloudBrowserConnections,
  useDisconnectCloudBrowser,
} from '../../../facades/browser-cloud/hooks'
import { Pill } from '../../primitives/Pill'
import { SectionLabel } from '../../primitives/SectionLabel'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { FormError } from '../../shared/FormActions'
import { BrowserHomepageField } from './BrowserHomepageField'
import { CloudBrowserConnectionForm } from './CloudBrowserConnectionForm'
import {
  SETTING_KEYS,
  settingFor,
  useScopedSettings,
  useWriteScopedSetting,
} from '../../../facades/settings/hooks'
import { InertGate, ScopedSettingLock, scopedSettingLockReason } from '../settings/ScopedSettingGate'

const OWNER_ONLY = 'Only the organisation owner connects, replaces or disconnects this account.'

type CloudBrowserPanelProps = {
  scope: CloudBrowserScope
  /** Required at team scope: which team's account this is. */
  teamId?: string | null
}

const HEALTH_COPY: Record<string, string> = {
  auth_failed: 'The saved key was rejected. Replace it to start browsing again.',
  unreachable: 'The cloud browser could not be reached the last time an agent tried.',
  disabled_by_owner: 'Saved sign-ins remain in your account. Reconnect to use them again.',
}

const SCOPE_COPY: Record<CloudBrowserScope, { title: string; blurb: string; empty: string }> = {
  organization: {
    title: 'Company account',
    // Browserbase is named once, here, where a person actually needs it: the
    // account they are about to connect. Every other message in this panel
    // says "cloud browser" or "account" instead.
    blurb:
      'Connect the organisation’s Browserbase account. Every agent granted the browser '
      + 'tools can then open a browser, for anyone who asks them to.',
    empty: 'No company account is connected, so only people with their own account can browse.',
  },
  team: {
    title: 'Team account',
    blurb:
      'Connect a cloud browser account for this team. It sits between the company account '
      + 'and people’s own, and agents working for this team use it by default.',
    empty:
      'No team account is connected, so this team falls back to the company account or to '
      + 'people’s own.',
  },
  user: {
    title: 'Your account',
    blurb:
      'Connect your own cloud browser account. It powers only the runs you start, and the '
      + 'free tier is enough to try this out.',
    empty: 'Connect your own account to let your agents browse before the company subscribes.',
  },
}

/**
 * One panel, three homes: the company account and a team's on Company
 * connections at the organisation's and that team's scope, and a person's on
 * their connected accounts.
 *
 * One component rather than three because everything it carries — the
 * connection, the lock that stops a level below overriding it, the home page —
 * cascades the same way, and a second copy of that reasoning is how the levels
 * drift apart.
 */
export const CloudBrowserPanel = ({ scope, teamId = null }: CloudBrowserPanelProps) => {
  const { t } = useTranslation('browserCloud')
  const connections = useCloudBrowserConnections()
  const disconnect = useDisconnectCloudBrowser()
  // A shared account — the company's or a team's — is the owner's to connect,
  // replace and disconnect (the connection routes are `requireOwner`), while
  // the lock and the home page are any owner's or admin's scoped settings. So
  // an admin keeps those two, and sees the account's controls greyed with who
  // holds them rather than a key field the server will refuse.
  const isOwner = useIsOwner()
  const mayConnect = scope === 'user' || isOwner
  // Both browser keys in one request: they are drawn a few centimetres apart
  // at the same level, and a second query would resolve the same cascade again.
  const settings = useScopedSettings(
    scope,
    [SETTING_KEYS.browserConnection, SETTING_KEYS.browserHomepage],
    teamId,
  )
  const writeSetting = useWriteScopedSetting()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const copy = {
    title: t(`cloud.scope.${scope}.title`),
    blurb: t(`cloud.scope.${scope}.blurb`),
    empty: t(`cloud.scope.${scope}.empty`),
  }
  const setting = settingFor(settings.data, SETTING_KEYS.browserConnection)
  const homepageSetting = settingFor(settings.data, SETTING_KEYS.browserHomepage)
  const rows: CloudBrowserConnectionRecord[] = connections.data?.connections ?? []
  const connection = rows.find((row) =>
    scope === 'organization' ? row.scope === 'organization'
    : scope === 'team' ? row.scope === 'team' && row.teamId === teamId
    : row.scope === 'user' && row.isMine)
  const connected = connection?.status === 'active'
  const disconnected = connection?.status === 'disabled'

  const setLock = (locked: boolean) => {
    setError(null)
    writeSetting.mutate(
      { key: SETTING_KEYS.browserConnection, locked, scope, teamId, value: null },
      {
        onError: () => setError(t('cloud.saveFailed')),
      },
    )
  }

  const remove = () => {
    if (!connection) return
    setError(null)
    disconnect.mutate(connection.id, {
      onError: () => {
        setError(t('cloud.disconnectFailed'))
        setConfirming(false)
      },
      onSuccess: () => setConfirming(false),
    })
  }

  return (
    <section className="admin-card p-4" id={`cloud-browsers-${scope}`}>
      <SectionLabel>{t(scope === 'user' ? 'cloud.browserSection' : 'cloud.section')}</SectionLabel>
      <div className="mt-3 flex items-start justify-between gap-4">
        <div className="max-w-xl">
          <h2 className="font-semibold text-[color:var(--tx)]">{copy.title}</h2>
          {connections.isLoading ? (
            <p className="mt-1 text-sm text-[color:var(--tx2)]">Loading…</p>
          ) : connections.isError ? (
            <p className="mt-1 text-sm text-[color:var(--danger)]">
              Could not check saved browser accounts. Try again before reconnecting.
            </p>
          ) : connection ? (
            <p className="mt-1 text-sm text-[color:var(--tx2)]">
              {disconnected
                ? 'Saved sign-ins remain in your account. Reconnect to use them again.'
                : <>
                    {connection.projectId ? (
                      <>{t('cloud.project')} <span className="font-mono">{connection.projectId}</span></>
                    ) : t('cloud.connected')}
                    {connection.usedMinutes > 0
                      ? ` · ${t('cloud.minutesUsed', { count: connection.usedMinutes })}`
                      : ` · ${t('cloud.noTimeUsed')}`}
                    {connection.liveSessions > 0
                      ? ` · ${t('cloud.openNow', { count: connection.liveSessions })}`
                      : ''}
                  </>}
            </p>
          ) : (
            <p className="mt-1 text-sm text-[color:var(--tx2)]">{copy.empty}</p>
          )}
          {connection && !disconnected && connection.status !== 'active' ? (
            <p className="mt-2 text-sm text-[color:var(--danger)]">
              {t(connection.healthReason === 'auth_failed' ? 'cloud.health.authFailed'
                : connection.healthReason === 'unreachable' ? 'cloud.health.unreachable'
                  : connection.healthReason === 'disabled_by_owner' ? 'cloud.health.disabled'
                    : 'cloud.health.attention')}
            </p>
          ) : null}
        </div>
        {connection ? (
          <Pill tone={connected ? 'success' : 'warning'}>
            {t(connected ? 'cloud.connected' : disconnected ? 'cloud.disconnected' : 'cloud.needsAttention')}
          </Pill>
        ) : null}
      </div>

      {/* One gate, two reasons: a level above locked the account, or the
          account is the owner's. Either way the form stays, greyed, saying who. */}
      {!connections.isLoading && !connections.isError ? (
        <InertGate reason={scopedSettingLockReason(setting) ?? (mayConnect ? null : OWNER_ONLY)}>
          <CloudBrowserConnectionForm
            blurb={copy.blurb}
            connected={connected}
            reconnect={Boolean(connection) && !connected}
            scope={scope}
            teamId={teamId}
          />
        </InertGate>
      ) : null}

      {setting?.canEdit && scope !== 'user' ? (
        <div className="mt-4 border-t border-[color:var(--sep)] pt-3">
          <ScopedSettingLock
            disabled={writeSetting.isPending}
            locked={setting.lockedHere}
            onChange={setLock}
            scope={scope}
          />
        </div>
      ) : null}

      <BrowserHomepageField scope={scope} setting={homepageSetting} teamId={teamId} />

      {connection && !disconnected ? (
        <div className="mt-4 border-t border-[color:var(--sep)] pt-3">
          <button
            className="admin-button admin-button-danger admin-button-compact"
            disabled={!mayConnect || disconnect.isPending}
            onClick={() => setConfirming(true)}
            title={mayConnect ? undefined : OWNER_ONLY}
            type="button"
          >
            {t('cloud.disconnect')}
          </button>
          <p className="mt-2 text-xs text-[color:var(--tx3)]">
            Disconnecting deletes the stored key but keeps saved browser sign-ins there.
            Any browsers still open must be closed first, because nothing could tell it
            to stop them afterwards.
          </p>
        </div>
      ) : null}

      <FormError className="mt-3">{error}</FormError>

      <ConfirmDialog
        body="Agents will not be able to open a browser through this account until it is reconnected. Saved browser sign-ins stay there."
        confirmLabel="Disconnect"
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={remove}
        open={confirming}
        pending={disconnect.isPending}
        title="Disconnect this cloud browser account?"
      />
    </section>
  )
}
