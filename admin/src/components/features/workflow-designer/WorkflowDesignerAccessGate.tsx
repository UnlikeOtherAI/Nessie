import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useWorkflowDesignerBack } from './useWorkflowDesignerBack'
import { OrganizationAdminGate } from '../../shared/OrganizationAdminGate'
import { ScreenHeader } from '../../shared/ScreenHeader'

/**
 * The designer's door: saving a workflow template is owner/admin-only on the
 * server, so a viewer without that access gets the shared refusal — with Back —
 * instead of a canvas whose every edit would be refused. It reads the same
 * session derivation as the Workflows tab and "Test run"
 * (`useIsOrganizationAdmin`); an unresolved session counts as no access, so
 * nothing editable renders, and no autosave runs, until access is confirmed.
 */
export const WorkflowDesignerAccessGate = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation('workflows')
  const canAuthor = useIsOrganizationAdmin()
  const back = useWorkflowDesignerBack()

  if (canAuthor) return <>{children}</>

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="workflow-designer-access-required">
      <ScreenHeader flowOwnsBack onBack={back} title={t('designer')} />
      <OrganizationAdminGate />
    </div>
  )
}
