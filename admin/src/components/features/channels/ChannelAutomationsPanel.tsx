import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { WorkflowInstallationRecordSchema } from '@nessie/schemas'
import {
  useStartWorkflowRun,
  useUpdateWorkflowInstallation,
} from '../../../facades/workflows/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useToasts } from '../../../providers/ToastProvider'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Pill } from '../../primitives/Pill'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import {
  getInstallationTone,
} from '../workflows/presentation'
import { formatRelativeTime } from '../../../i18n/formatters'
import type { WorkflowInstallationRecord } from '../../../lib/api-client'
import { usePagedList } from '../../../facades/pagination/usePagedList'
import { workflowKeys } from '../../../facades/workflows/keys'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { PageBody, PageFooter } from '../../shared/PageBody'

/**
 * W20 — the channel Automations tab: the doorway from the place a person is
 * standing when "what runs here?" comes up. Lists the installations bound to
 * this channel with last-run status, run-now, and pause. The W19 matrix is
 * enforced server-side; the buttons simply hide for roles the API would
 * refuse (run-now for entitled channel members, pause for org admin/owner).
 */

const InstallationAutomationRow = ({
  installationId,
  workflowTemplateId,
  channelId,
  name,
  status,
  canPause,
  lastRun,
}: {
  installationId: string
  workflowTemplateId: string
  channelId: string
  name: string
  status: 'active' | 'disabled' | 'draft' | 'paused'
  canPause: boolean
  lastRun: WorkflowInstallationRecord['latestRun']
}) => {
  const { t, i18n } = useTranslation('channels')
  const navigate = useNavigate()
  const { pushToast } = useToasts()
  const startRun = useStartWorkflowRun()
  const updateInstallation = useUpdateWorkflowInstallation()

  const runNow = () => {
    startRun.mutate(
      { installationId },
      {
        onError: (error) =>
          pushToast({ body: formErrorMessage(error, t('child.automation.startFailed')), title: t('child.automation.startFailed') }),
        onSuccess: () =>
          pushToast({ body: t('child.automation.startedBody', { name }), title: t('child.automation.startedTitle') }),
      },
    )
  }

  const togglePause = () => {
    const nextStatus = status === 'paused' ? 'active' : 'paused'
    updateInstallation.mutate(
      { installationId, status: nextStatus },
      {
        onError: (error) =>
          pushToast({ body: formErrorMessage(error, t('child.automation.updateFailed')), title: t('child.automation.updateFailed') }),
        onSuccess: () =>
          pushToast({
            body: t(nextStatus === 'paused' ? 'child.automation.pausedBody' : 'child.automation.resumedBody', { name }),
            title: t(nextStatus === 'paused' ? 'child.automation.pausedTitle' : 'child.automation.resumedTitle'),
          }),
      },
    )
  }

  return (
    <div className="admin-card flex min-w-0 flex-col items-stretch gap-3 p-3 sm:flex-row sm:items-center"
      data-testid="channel-automation-row"
      data-installation-id={installationId}>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold text-[var(--tx)]">{name}</span>
          <Pill tone={getInstallationTone(status)}>{t(`child.automation.status.${status}`)}</Pill>
        </div>
        {lastRun !== undefined ? <div className="mt-1 text-xs text-[color:var(--tx3)]"
          data-testid="channel-automation-last-run">
          {lastRun
            ? t('child.automation.lastRun', {
              status: t(`child.automation.runStatus.${lastRun.status}`),
              time: formatRelativeTime(lastRun.createdAt, i18n.language),
            })
            : t('child.automation.neverRun')}
        </div> : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <button
          className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] disabled:opacity-50"
          data-testid="channel-automation-run-now"
          disabled={startRun.isPending || status !== 'active'}
          onClick={runNow}
          type="button"
        >
          {t('child.automation.runNow')}
        </button>
        {canPause ? (
          <button
            className="rounded-md border border-[color:var(--sep)] px-3 py-1.5 text-xs font-semibold text-[color:var(--tx2)] disabled:opacity-50"
            data-testid="channel-automation-pause"
            disabled={updateInstallation.isPending}
            onClick={togglePause}
            type="button"
          >
            {t(status === 'paused' ? 'child.automation.resume' : 'child.automation.pause')}
          </button>
        ) : null}
        <button
          className="rounded-md px-2 py-1.5 text-xs font-semibold text-[color:var(--tx3)] hover:text-[var(--tx)]"
          onClick={() =>
            navigate('/admin/automations?' + new URLSearchParams({ tab: 'workflows',
              template: workflowTemplateId, installation: installationId }))
          }
          type="button"
        >
          {t('child.automation.open')}
        </button>
      </div>
      <span className="hidden" data-testid="channel-automation-channel">{channelId}</span>
    </div>
  )
}

export const ChannelAutomationsPanel = ({ channelId }: { channelId: string }) => {
  const { t } = useTranslation('channels')
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const isWorkflowAdmin = isOrganizationAdmin || (me?.user.roleIds.includes('admin') ?? false)
  const { t: commonT } = useTranslation('common')
  const installations = usePagedList<WorkflowInstallationRecord>({
    preferenceKey: 'channel-automations', paramPrefix: 'automations-', scope: channelId,
    path: '/api/workflow-installations', params: { channelId }, queryKey: workflowKeys.installationsForChannel(channelId),
    schema: WorkflowInstallationRecordSchema.array(),
  })

  return <div className="flex min-h-0 flex-1 flex-col" data-testid="channel-automations-panel">
    <PageBody>
      <QueryState query={installations.query} loadingLabel={t('child.automation.loading')}
        errorLabel={commonT('forms.actionFailed')}>
        {() => installations.items.length === 0 ?
        <div className="rounded-xl border border-dashed border-[color:var(--sep)] bg-[var(--scrim-weak)] p-8 text-center">
          <div className="text-sm font-semibold text-[var(--tx)]">{t('child.automation.emptyTitle')}</div>
          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[color:var(--tx3)]">
            {t('child.automation.emptyDescription')}
          </p>
        </div>
      : <div className="grid gap-3">{installations.items.map((installation) => (
        <InstallationAutomationRow
          key={installation.id}
          installationId={installation.id}
          workflowTemplateId={installation.workflowTemplateId}
          lastRun={installation.latestRun}
          channelId={channelId}
          name={installation.workflowTemplateName ?? t('child.automation.workflow')}
          status={installation.status}
          canPause={isWorkflowAdmin}
        />
      ))}</div>}
      </QueryState>
    </PageBody>
    <PageFooter><PaginationFooter {...installations} /></PageFooter>
  </div>
}
