import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { DirectBrowserSession } from '../../../lib/api-client'
import { useResetDirectBrowser } from '../../../facades/browser-cloud/hooks'
import { TabBar } from '../../primitives/TabBar'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { FormError } from '../../shared/FormActions'

/**
 * A person's direct use of the browser, from their conversation with
 * themselves (docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md,
 * step 3). These are the pieces the shared Browser column adds for it; the
 * column, its resting face and its viewer are the agent conversation's own.
 */

export const DIRECT_BROWSER_SESSIONS: readonly DirectBrowserSession[] = ['personal', 'team', 'private']

/** Which session the person opens: personal, the team's, or a private window. */
export const DirectSessionPicker = ({
  disabled = false,
  onChange,
  value,
}: {
  disabled?: boolean
  onChange: (session: DirectBrowserSession) => void
  value: DirectBrowserSession
}) => {
  const { t } = useTranslation('browserCloud')
  return (
    <TabBar
      ariaLabel={t('direct.pickerLabel')}
      collapse="never"
      items={DIRECT_BROWSER_SESSIONS.map((session) => ({
        disabled,
        label: t(`direct.session.${session}`),
        value: session,
      }))}
      onChange={onChange}
      role="radiogroup"
      size="sm"
      value={value}
    />
  )
}

/**
 * What the chosen session is for and who it is shared with, and — for a
 * saved session the person may reset — how a sign-in saved there is removed.
 */
export const DirectSessionNotes = ({
  canReset,
  hasBrowser,
  session,
  threadId,
}: {
  canReset: boolean
  hasBrowser: boolean
  session: DirectBrowserSession
  threadId: string | null
}) => {
  const { t } = useTranslation('browserCloud')
  const reset = useResetDirectBrowser(threadId)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const saved = session === 'private' ? null : session
  return (
    <div className="grid gap-2 px-3 pb-3">
      <p className="text-sm text-[color:var(--tx2)]">{t(`direct.about.${session}`)}</p>
      {saved && hasBrowser ? (
        <div className="grid gap-1">
          <div>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={!canReset || reset.isPending}
              onClick={() => setConfirming(true)}
              type="button"
            >
              {t('agent.signOutReset')}
            </button>
          </div>
          <p className="text-xs text-[color:var(--tx3)]">
            {t(saved === 'team' ? 'direct.resetWhoTeam' : 'direct.resetWhoPersonal')}
          </p>
        </div>
      ) : null}
      <FormError>{error}</FormError>
      {saved ? (
        <ConfirmDialog
          body={t(saved === 'team' ? 'agent.resetWarningTeam' : 'direct.resetWarningPersonal')}
          confirmLabel={t('agent.signOutReset')}
          destructive
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setError(null)
            reset.mutate(saved, {
              onError: () => setError(t('agent.resetError')),
              onSettled: () => setConfirming(false),
            })
          }}
          open={confirming}
          pending={reset.isPending}
          title={t(saved === 'team' ? 'agent.resetTitleTeam' : 'direct.resetTitlePersonal')}
        />
      ) : null}
    </div>
  )
}

/**
 * "Shared with the whole team", asked before the person takes the controls of
 * a team session: a sign-in entered there is saved into the team browser,
 * where every agent of the team can use it. The server refuses to save one
 * without this answer (`recordAgentBrowserLogin`); this is where it is asked.
 */
export const TeamShareConfirmDialog = ({
  blocking = false,
  onCancel,
  onConfirm,
  open,
  pending = false,
}: {
  blocking?: boolean
  onCancel: () => void
  onConfirm: () => void
  open: boolean
  pending?: boolean
}) => {
  const { t } = useTranslation('browserCloud')
  return (
    <ConfirmDialog
      blocking={blocking}
      body={(
        <span className="grid gap-2">
          <span>{t('direct.teamShare.body')}</span>
          <span>{t('direct.teamShare.removal')}</span>
        </span>
      )}
      cancelLabel={t('common.cancel')}
      confirmLabel={t('direct.teamShare.confirm')}
      onCancel={onCancel}
      onConfirm={onConfirm}
      open={open}
      pending={pending}
      title={t('direct.teamShare.title')}
    />
  )
}
