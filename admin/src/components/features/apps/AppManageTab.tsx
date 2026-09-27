import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { AppDetailRecord } from '@nessie/schemas'
import { useSetAppLocked } from '../../../facades/apps/lock-hooks'
import { useIsOwner } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { mcpInstanceToolsPath } from '../../../facades/tools/mcp-instance-tool-filter'
import { useMcpToolRegistry, useSetToolRegistryStatus } from '../../../facades/tool-grants/hooks'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Section } from '../../shared/PageBody'
import { appText } from '../../../i18n/apps'

const linkClass = 'text-[color:var(--lnk)] hover:underline'

/**
 * The capabilities this app's accounts discovered that nobody may use yet.
 * An app installed for a project, a channel or the company is not granted by
 * being installed: what it can do stays off until an organisation owner
 * approves it, and then off per agent until someone gives an agent access.
 * The registry route is the owner's, so an admin is told who reviews.
 */
const ReviewCapabilities = ({ app }: { app: AppDetailRecord }) => {
  const isOwner = useIsOwner()
  const registry = useMcpToolRegistry({ status: 'pending_review' }, isOwner)
  const setStatus = useSetToolRegistryStatus()
  const [error, setError] = useState<string | null>(null)
  const connectionIds = useMemo(() => new Set(app.connections.map((connection) => connection.id)), [app.connections])
  const waiting = useMemo(
    () => (registry.data ?? []).filter((tool) => tool.mcpInstanceId !== null && connectionIds.has(tool.mcpInstanceId)),
    [connectionIds, registry.data],
  )

  if (!isOwner) {
    return <p className="text-sm text-[color:var(--tx2)]">{appText('manage.ownerOnly')}</p>
  }
  if (registry.isPending) return <p className="text-sm text-[color:var(--tx3)]">{appText('manage.checking')}</p>
  if (registry.isError) {
    return <p className="text-sm text-[color:var(--danger-text)]" role="alert">{appText('manage.checkFailed')}</p>
  }
  if (waiting.length === 0) {
    return <p className="text-sm text-[color:var(--tx2)]">{appText('manage.nothingWaiting')}</p>
  }

  const decide = (status: 'active' | 'disabled') => {
    setError(null)
    setStatus.mutate(
      { status, toolRegistryEntryIds: waiting.map((tool) => tool.id) },
      { onError: (cause: unknown) => setError(formErrorMessage(cause, appText('manage.reviewSaveFailed'))) },
    )
  }
  const firstInstance = waiting[0]?.mcpInstanceId

  return (
    <div className="grid gap-3" data-testid="app-review-capabilities">
      <p className="text-sm text-[color:var(--tx2)]">
        {waiting.length === 1
          ? appText('manage.oneWaiting')
          : appText('manage.manyWaiting', { count: waiting.length })}
      </p>
      <ul className="grid divide-y divide-[color:var(--sep)] text-sm">
        {waiting.map((tool) => (
          <li className="py-2" key={tool.id}>
            <span className="font-medium text-[color:var(--tx)]">{tool.label}</span>
            {tool.description ? <span className="block text-xs text-[color:var(--tx3)]">{tool.description}</span> : null}
          </li>
        ))}
      </ul>
      {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="admin-button admin-button-primary"
          disabled={setStatus.isPending}
          onClick={() => decide('active')}
          type="button"
        >
          {appText('manage.approveAll')}
        </button>
        <button
          className="admin-button admin-button-secondary"
          disabled={setStatus.isPending}
          onClick={() => decide('disabled')}
          type="button"
        >
          {appText('manage.keepOff')}
        </button>
        {firstInstance ? (
          <Link className={`${linkClass} text-sm`} to={mcpInstanceToolsPath(firstInstance)}>
            {appText('manage.reviewOneByOne')}
          </Link>
        ) : null}
      </div>
    </div>
  )
}

/**
 * Locking stops members connecting the app themselves; accounts that already
 * exist keep working. The server decides who may (`AppDetailRecord.canLock`):
 * an organisation's own app is its administrators', an app every organisation
 * on this Nessie shares is the instance administrator's, and one a product
 * manages is nobody's here.
 */
const LockControl = ({ app }: { app: AppDetailRecord }) => {
  const setLocked = useSetAppLocked()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const apply = (locked: boolean) => {
    setError(null)
    setLocked.mutate(
      { appId: app.id, locked },
      {
        onError: (cause: unknown) => setError(formErrorMessage(cause, appText('manage.lockChangeFailed'))),
        onSettled: () => setConfirming(false),
      },
    )
  }

  return (
    <div className="grid gap-3" data-testid="app-lock">
      <p className="text-sm text-[color:var(--tx2)]">
        {app.locked
          ? appText('manage.lockedStatus')
          : appText('manage.openStatus')}
      </p>
      {app.canLock ? (
        <div>
          <button
            className="admin-button admin-button-secondary"
            data-testid="app-lock-toggle"
            disabled={setLocked.isPending}
            onClick={() => (app.locked ? apply(false) : setConfirming(true))}
            type="button"
          >
            {app.locked ? appText('manage.unlock') : appText('manage.lock')}
          </button>
        </div>
      ) : (
        <p className="text-xs text-[color:var(--tx3)]" data-testid="app-lock-reason">
          {app.managedByIntegration
            ? appText('manage.productManaged')
            : appText('manage.instanceManaged')}
        </p>
      )}
      {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      <ConfirmDialog
        body={appText('manage.lockConfirmation')}
        confirmLabel={appText('manage.lock')}
        onCancel={() => setConfirming(false)}
        onConfirm={() => apply(true)}
        open={confirming}
        pending={setLocked.isPending}
        title={appText('manage.lockTitle', { name: app.displayName })}
      />
    </div>
  )
}

/** Manage: what an organisation's administrators decide about this app. */
export const AppManageTab = ({ app }: { app: AppDetailRecord }) => (
  <div className="grid gap-6" data-testid="app-manage">
    <Section title={appText('manage.reviewCapabilities')}>
      <ReviewCapabilities app={app} />
    </Section>
    <Section title={appText('manage.lock')}>
      <LockControl app={app} />
    </Section>
  </div>
)
