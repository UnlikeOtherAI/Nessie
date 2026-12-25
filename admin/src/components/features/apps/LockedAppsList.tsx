import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { AppLockScope, LockedAppRecord } from '@nessie/schemas'

import { useLockedApps, useSetAppLocked } from '../../../facades/apps/lock-hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { appText } from '../../../i18n/apps'
import { EmptyState } from '../../shared/EmptyState'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { InertGate } from '../settings/ScopedSettingGate'
import { AppIcon } from './AppIcon'
import { lockedAppRow, type LockerName } from './app-lock-presentation'
import { useLockerName } from './useLockerName'

const linkClass = 'text-[color:var(--lnk)] hover:underline'
const buttonClass = 'admin-button admin-button-secondary admin-button-compact'

type LockedAppRowProps = {
  app: LockedAppRecord
  nameOf: LockerName
  onUnlock: (app: LockedAppRecord, scope: AppLockScope) => void
  pending: boolean
}

/**
 * One locked app: its name opening its page, what locks it (how far each
 * lock reaches, since when, and who set it), how many accounts still work,
 * and an Unlock for each lock the viewer may lift. A lock that is somebody
 * else's keeps its control on screen, inert, saying who can lift it.
 */
const LockedAppRow = ({ app, nameOf, onUnlock, pending }: LockedAppRowProps) => {
  const row = lockedAppRow(app, nameOf)
  return (
    <Row
      data={{ 'data-testid': `locked-app-${app.slug ?? app.id}` }}
      leading={<AppIcon displayName={app.displayName} iconUrl={app.iconUrl} size={32} />}
      title={<Link className={linkClass} to={row.href}>{row.title}</Link>}
    >
      <span className="mt-0.5 grid gap-0.5 text-xs text-[color:var(--tx3)]">
        {row.lines.map((line) => <span className="block whitespace-normal" key={line}>{line}</span>)}
      </span>
      {/* In the order the lines name the locks: the one every organisation
          shares first. */}
      {row.held.map((held) => (
        <span className="mt-2 block" key={held.scope}>
          <InertGate reason={held.reason}>
            <button className={buttonClass} type="button">{held.label}</button>
          </InertGate>
        </span>
      ))}
      {row.unlock.length > 0 ? (
        <span className="mt-2 flex flex-wrap gap-2">
          {row.unlock.map((action) => (
            <button
              className={buttonClass}
              disabled={pending}
              key={action.scope}
              onClick={() => onUnlock(app, action.scope)}
              type="button"
            >
              {action.label}
            </button>
          ))}
        </span>
      ) : null}
    </Row>
  )
}

/**
 * Company connections › Locked apps: every app locked for this organisation,
 * read whole (`GET /api/v1/integrations/apps?locked=true`) — the instance administrator's
 * locks, which reach every organisation on this Nessie, and the
 * organisation's own. Members can no longer connect these themselves;
 * accounts already connected keep working until somebody removes them.
 */
export const useAppLocks = () => {
  const locked = useLockedApps()
  const setLocked = useSetAppLocked()
  const nameOf = useLockerName()
  const [error, setError] = useState<string | null>(null)

  const unlock = (app: LockedAppRecord, scope: AppLockScope) => {
    setError(null)
    setLocked.mutate(
      { appId: app.id, locked: false, scope },
      { onError: (cause) => setError(formErrorMessage(cause, appText('locks.unlockError', { name: app.displayName }))) },
    )
  }

  return { locked, setLocked, nameOf, error, unlock }
}

export const LockedAppsList = () => {
  const { locked, setLocked, nameOf, error, unlock } = useAppLocks()
  return (
    <Section
      description={appText('locks.list.description')}
      title={appText('locks.list.title')}
    >
      {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      <QueryState
        className="py-4"
        errorLabel={appText('locks.list.loadError')}
        loadingLabel={appText('locks.list.loading')}
        query={locked}
      >
        {() => {
          const apps = locked.data?.apps ?? []
          return apps.length === 0 ? (
            <EmptyState action={<Link className={linkClass} to="/admin/apps?tier=all">{appText('catalogue.browseAll')}</Link>}>
              {appText('locks.list.empty')}
            </EmptyState>
          ) : (
            <RowList label={appText('locks.list.title')}>
              {apps.map((app) => (
                <LockedAppRow
                  app={app}
                  key={app.id}
                  nameOf={nameOf}
                  onUnlock={unlock}
                  pending={setLocked.isPending}
                />
              ))}
            </RowList>
          )
        }}
      </QueryState>
    </Section>
  )
}
