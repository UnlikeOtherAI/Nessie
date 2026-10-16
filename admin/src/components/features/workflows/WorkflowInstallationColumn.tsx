import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkflowRunRecord } from '../../../lib/api-client'
import { useWorkflowInstallation, useWorkflowTemplate, useWorkflowTemplateInstallations,
  useWorkflowTemplatesPage } from '../../../facades/workflows/hooks'
import { usePagedList } from '../../../facades/pagination/usePagedList'
import { workflowKeys } from '../../../facades/workflows/keys'
import { ColumnBrowserColumn } from '../../shared/column-browser/ColumnBrowserColumn'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { WorkflowInstallationDetail } from './WorkflowInstallationDetail'

type Props = Omit<ComponentProps<typeof WorkflowInstallationDetail>, 'installation' | 'runsList'> & {
  installationId: string
  workflowTemplateId?: string
  canReadTemplate?: boolean
  onBack: () => void
}

/** An explicit URL opens its owning stage before dependent metadata has arrived. */
export const WorkflowInstallationColumn = ({ installationId, workflowTemplateId, canReadTemplate = false,
  onBack, ...props }: Props) => {
  const { t } = useTranslation('workflows')
  const { t: tCommon } = useTranslation('common')
  const inventory = useWorkflowTemplateInstallations(workflowTemplateId)
  const visible = inventory.items.find(row => row.id === installationId
    && row.workflowTemplateId === workflowTemplateId)
  const exact = useWorkflowInstallation({ installationId, workflowTemplateId },
    inventory.query.isSuccess && !visible)
  const catalogue = useWorkflowTemplatesPage(canReadTemplate)
  const listedTemplate = catalogue.items.find(row => row.id === workflowTemplateId)
  const exactTemplate = useWorkflowTemplate(workflowTemplateId,
    canReadTemplate && catalogue.query.isSuccess && !listedTemplate)
  const selectedTemplate = exactTemplate.isError ? undefined : listedTemplate
    ?? (exactTemplate.data?.id === workflowTemplateId ? exactTemplate.data : undefined)
  const templateSource = catalogue.query.isSuccess ? exactTemplate : catalogue.query
  const templateReady = !canReadTemplate || Boolean(selectedTemplate)
  // A refused exact read remains closed until its canonical Retry succeeds.
  const installation = exact.isError ? undefined : visible ?? exact.data
  const readyInstallation = templateReady ? installation : undefined
  const runs = usePagedList<WorkflowRunRecord>({ preferenceKey: 'workflow-runs',
    enabled: Boolean(readyInstallation), path: `/api/workflow-installations/${installationId}/runs`,
    paramPrefix: 'runs-', queryKey: workflowKeys.installationRuns(installationId),
  })
  const source = inventory.query.isError ? inventory.query : exact.isError ? exact
    : !templateReady ? templateSource : inventory.query.isSuccess ? exact : inventory.query
  const isEmpty = !workflowTemplateId || (!installation && exact.isSuccess)
    || (canReadTemplate && templateSource.isSuccess && !selectedTemplate)
  return <ColumnBrowserColumn showBack onBack={onBack}
    title={t('installationTitle', { id: installationId.slice(0, 8) })}
    footer={readyInstallation ? <PaginationFooter {...runs} /> : undefined}>
    <QueryState errorLabel={t('loadWorkflowsError')} loadingLabel={tCommon('loading')}
      emptyLabel={tCommon('pagination.empty')}
      isEmpty={isEmpty}
      query={{ isError: source.isError, refetch: source.refetch,
        isLoading: Boolean(workflowTemplateId) && !readyInstallation && !source.isError && !isEmpty }}>
      {() => readyInstallation ? <WorkflowInstallationDetail {...props} installation={readyInstallation}
        template={canReadTemplate ? selectedTemplate : props.template} runsList={runs} /> : null}
    </QueryState>
  </ColumnBrowserColumn>
}
