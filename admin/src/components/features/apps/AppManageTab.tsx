import { Skeleton } from '../../primitives/Skeleton'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { AppDetailRecord } from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { appText } from '../../../i18n/apps'
import { mcpInstanceToolsPath } from '../../../facades/tools/mcp-instance-tool-filter'
import { useMcpToolRegistry, useSetToolRegistryStatus } from '../../../facades/tool-grants/hooks'
import { Section } from '../../shared/PageBody'
import { AppLockControl } from './AppLockControl'
import { AppTransportControl } from './AppTransportControl'
import { appIsManagedDeepCrm } from './app-detail-view'

const linkClass = 'text-[color:var(--lnk)] hover:underline'

/**
 * The capabilities this app's accounts discovered that nobody may use yet.
 * An app installed for a project, a channel or the company is not granted by
 * being installed: what it can do stays off until an organisation owner
 * approves it, and then off per agent until someone gives an agent access.
 * The registry route is the owner's, so an admin is told who reviews.
 */
export const useReviewCapabilities = ({ app }: { app: AppDetailRecord }) => {
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const registry = useMcpToolRegistry({ status: 'pending_review' }, isOrganizationAdmin)
  const setStatus = useSetToolRegistryStatus()
  const [error, setError] = useState<string | null>(null)
  const connectionIds = useMemo(() => new Set(app.connections.map((connection) => connection.id)), [app.connections])
  const connectionNameById = useMemo(
    () => new Map(app.connections.map((connection) => [connection.id, connection.displayName])),
    [app.connections],
  )
  const waiting = useMemo(
    () => (registry.data ?? []).filter((tool) => tool.mcpInstanceId !== null && connectionIds.has(tool.mcpInstanceId)),
    [connectionIds, registry.data],
  )

  const decide = (status: 'active' | 'disabled') => {
    setError(null)
    setStatus.mutate(
      { status, toolRegistryEntryIds: waiting.map((tool) => tool.id) },
      { onError: (cause) => setError(formErrorMessage(cause, appText('manage.reviewSaveFailed'))) },
    )
  }
  const waitingInstanceIds = [...new Set(
    waiting.map((tool) => tool.mcpInstanceId).filter((id): id is string => Boolean(id)),
  )]

  return { isOrganizationAdmin, registry, waiting, waitingInstanceIds, connectionNameById, error, setStatus, decide }
}

const ReviewCapabilities = ({ app }: { app: AppDetailRecord }) => {
  const { isOrganizationAdmin, registry, waiting, waitingInstanceIds, connectionNameById, error, setStatus,
    decide } = useReviewCapabilities({ app })
  if (!isOrganizationAdmin) {
    return <p className="text-sm text-[color:var(--tx2)]">{appText('manage.ownerOnly')}</p>
  }
  if (registry.isPending) return <Skeleton label={appText('manage.checking')} variant="list" />
  if (registry.isError) {
    return <p className="text-sm text-[color:var(--danger-text)]" role="alert">{appText('manage.checkFailed')}</p>
  }
  if (waiting.length === 0) {
    return <p className="text-sm text-[color:var(--tx2)]">{appText('manage.nothingWaiting')}</p>
  }

  return (
    <div className="grid gap-3" data-testid="app-review-capabilities">
      <p className="text-sm text-[color:var(--tx2)]">
        {waiting.length === 1 ? appText('manage.oneWaiting') : appText('manage.manyWaiting', { count: waiting.length })}
      </p>
      <ul className="grid divide-y divide-[color:var(--sep)] text-sm">
        {waiting.map((tool) => {
          const accountName = app.connections.length > 1 && tool.mcpInstanceId
            ? connectionNameById.get(tool.mcpInstanceId) : undefined
          return (
            <li className="py-2" key={tool.id}>
              <span className="font-medium text-[color:var(--tx)]">{tool.label}</span>
              {accountName ? <span className="ml-2 text-xs text-[color:var(--tx3)]">{accountName}</span> : null}
              {tool.description ? <span className="block text-xs text-[color:var(--tx3)]">{tool.description}</span> : null}
            </li>
          )
        })}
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
        {waitingInstanceIds.length === 1 ? (
          <Link className={`${linkClass} text-sm`} to={mcpInstanceToolsPath(waitingInstanceIds[0]!)}>
            {appText('manage.reviewOneByOne')}
          </Link>
        ) : waitingInstanceIds.map((instanceId) => (
          <Link className={`${linkClass} text-sm`} key={instanceId} to={mcpInstanceToolsPath(instanceId)}>
            {`${appText('manage.reviewOneByOne')} · ${connectionNameById.get(instanceId) ?? instanceId}`}
          </Link>
        ))}
      </div>
    </div>
  )
}

/**
 * Manage: what an organisation's administrators decide about this app.
 * DeepCRM offers no review: the team's CRM choice stands in for it and its
 * projection activates every tool DeepCRM lists, so nothing ever waits there
 * (team-enablement.md → "The app page"); who holds which tool is the Agents
 * tab's. Lock is offered as for any managed entry, which refuses.
 */
export const AppManageTab = ({ app, administers }: { app: AppDetailRecord; administers: boolean }) => (
  <div className="grid gap-6" data-testid="app-manage">
    {app.canEditTransport ? (
      <Section title={appText('manage.transportTitle')}>
        <AppTransportControl app={app} />
      </Section>
    ) : null}
    {!administers || appIsManagedDeepCrm(app) ? null : (
      <Section title={appText('manage.reviewCapabilities')}>
        <ReviewCapabilities app={app} />
      </Section>
    )}
    {administers ? (
      <Section title={appText('manage.lock')}>
        <AppLockControl app={app} />
      </Section>
    ) : null}
  </div>
)
