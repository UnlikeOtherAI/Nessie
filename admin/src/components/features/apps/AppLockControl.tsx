import { useState } from 'react'
import type { AppDetailRecord, AppLockScope } from '@nessie/schemas'

import { useSetAppLocked } from '../../../facades/apps/lock-hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { appText } from '../../../i18n/apps'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { InertGate } from '../settings/ScopedSettingGate'
import { lockActionLabel, lockControlModel, type LockAction } from './app-lock-presentation'
import { useLockerName } from './useLockerName'

export const CONFIRM: Record<AppLockScope, { audience: string; body: string }> = {
  instance: {
    audience: appText('locks.confirm.audience.instance'),
    body: appText('locks.confirm.body.instance'),
  },
  organization: {
    audience: appText('locks.confirm.audience.organization'),
    body: appText('locks.confirm.body.organization'),
  },
}

/**
 * Manage › Lock. Locking stops members connecting the app themselves;
 * accounts that already exist keep working. Two locks can hold an app, and
 * the page says which: the instance administrator's, for every organisation
 * on this Nessie, and the organisation's own, set by its owners and admins
 * for them alone. The viewer gets a control for each lock the server says is
 * theirs (`lockScopes`); a lock in force that is somebody else's keeps its
 * control on screen, inert, naming who can lift it.
 */
export const useAppLock = ({ app }: { app: AppDetailRecord }) => {
  const setLocked = useSetAppLocked()
  const nameOf = useLockerName()
  // The scope outlives `open`, so the dialog keeps its words while it closes.
  const [confirm, setConfirm] = useState<{ open: boolean; scope: AppLockScope }>({
    open: false,
    scope: 'organization',
  })
  const [error, setError] = useState<string | null>(null)
  const model = lockControlModel(app, nameOf)
  const close = () => setConfirm((current) => ({ ...current, open: false }))

  const apply = (scope: AppLockScope, locked: boolean) => {
    setError(null)
    setLocked.mutate(
      { appId: app.id, locked, scope },
      {
        onError: (cause) => setError(formErrorMessage(cause, appText('locks.changeError'))),
        onSettled: close,
      },
    )
  }
  // Lifting a lock needs no second thought; putting one on asks first.
  const press = (action: LockAction) =>
    action.locked ? apply(action.scope, false) : setConfirm({ open: true, scope: action.scope })

  return { setLocked, confirm, error, model, close, apply, press }
}

export const AppLockControl = ({ app }: { app: AppDetailRecord }) => {
  const { setLocked, confirm, error, model, close, apply, press } = useAppLock({ app })
  return (
    <div className="grid gap-3" data-testid="app-lock">
      <div className="grid gap-1 text-sm text-[color:var(--tx2)]" data-testid="app-lock-state">
        {model.lines.map((line) => <p key={line}>{line}</p>)}
        {model.consequence ? <p>{model.consequence}</p> : null}
      </div>
      {/* A lock in force that is somebody else's comes first: it is the one
          the sentences above describe, and the viewer's own lock is an extra. */}
      {model.held.map((held) => (
        <InertGate key={held.scope} reason={held.reason}>
          <button className="admin-button admin-button-secondary" type="button">{held.label}</button>
        </InertGate>
      ))}
      {model.actions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {model.actions.map((action) => (
            <button
              className="admin-button admin-button-secondary"
              data-testid={`app-lock-toggle-${action.scope}`}
              disabled={setLocked.isPending}
              key={action.scope}
              onClick={() => press(action)}
              type="button"
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
      {model.unavailable ? (
        <p className="text-xs text-[color:var(--tx3)]" data-testid="app-lock-reason">{model.unavailable}</p>
      ) : null}
      {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      <ConfirmDialog
        body={CONFIRM[confirm.scope].body}
        confirmLabel={lockActionLabel(confirm.scope, false)}
        onCancel={close}
        onConfirm={() => apply(confirm.scope, true)}
        open={confirm.open}
        pending={setLocked.isPending}
        title={appText(`locks.confirm.title.${confirm.scope}`, {
          name: app.displayName, audience: CONFIRM[confirm.scope].audience,
        })}
      />
    </div>
  )
}
