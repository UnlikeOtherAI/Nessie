import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkflowRunRecord } from '../../../lib/api-client'
import { useWorkflowInstallation, useWorkflowTemplateInstallations } from '../../../facades/workflows/hooks'
import { usePagedList } from '../../../facades/pagination/usePagedList'
import { workflowKeys } from '../../../facades/workflows/keys'
import { ColumnBrowserColumn } from '../../shared/column-browser/ColumnBrowserColumn'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { WorkflowInstallationDetail } from './WorkflowInstallationDetail'

type Props = Omit<ComponentProps<typeof WorkflowInstallationDetail>, 'installation' | 'runsList'> & {
  installationId: string
  workflowTemplateId?: string
  onBack: () => void
}

/** An explicit URL opens its owning stage before dependent metadata has arrived. */
export const WorkflowInstallationColumn = ({ installationId, workflowTemplateId, onBack, ...props }: Props) => {
  const { t } = useTranslation('workflows')
  const { t: tCommon } = useTranslation('common')
  const inventory = useWorkflowTemplateInstallations(workflowTemplateId)
  const visible = inventory.items.find(row => row.id === installationId
    && row.workflowTemplateId === workflowTemplateId)
  const exact = useWorkflowInstallation({ installationId, workflowTemplateId },
    inventory.query.isSuccess && !visible)
  // A refused exact read remains closed until its canonical Retry succeeds.
  const installation = exact.isError ? undefined : visible ?? exact.data
  const runs = usePagedList<WorkflowRunRecord>({ preferenceKey: 'workflow-runs',
    enabled: Boolean(installation), path: `/api/workflow-installations/${installationId}/runs`,
    paramPrefix: 'runs-', queryKey: workflowKeys.installationRuns(installationId),
  })
  const source = inventory.query.isSuccess ? exact : inventory.query
  return <ColumnBrowserColumn showBack onBack={onBack}
    title={t('installationTitle', { id: installationId.slice(0, 8) })}
    footer={installation ? <PaginationFooter {...runs} /> : undefined}>
    <QueryState errorLabel={t('loadWorkflowsError')} loadingLabel={tCommon('loading')}
      emptyLabel={tCommon('pagination.empty')}
      isEmpty={!workflowTemplateId || (!installation && exact.isSuccess)}
      query={{ isError: source.isError, refetch: source.refetch,
        isLoading: Boolean(workflowTemplateId) && !installation && !source.isError && !source.isSuccess }}>
      {() => installation
        ? <WorkflowInstallationDetail {...props} installation={installation} runsList={runs} /> : null}
    </QueryState>
  </ColumnBrowserColumn>
}
