import { useMemo, type ComponentProps } from 'react'
import { useWorkflowTemplateInstallations } from '../../../facades/workflows/hooks'
import { ColumnBrowserColumn } from '../../shared/column-browser/ColumnBrowserColumn'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { WorkflowTemplateDetail } from './WorkflowTemplateDetail'

type Props = Omit<ComponentProps<typeof WorkflowTemplateDetail>, 'installations' | 'installationsTotal'> & {
  onBack: () => void
}

/** The visible template stage owns its page read, including later pages on phones. */
export const WorkflowTemplateColumn = ({ onBack, ...props }: Props) => {
  const list = useWorkflowTemplateInstallations(props.template.id)
  const installations = useMemo(() => [...list.items].sort((left, right) =>
    new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()), [list.items])
  return <ColumnBrowserColumn showBack onBack={onBack} title={props.template.name}
    footer={<div data-testid="workflow-template-installation-pagination"><PaginationFooter {...list} /></div>}>
    <WorkflowTemplateDetail {...props} installations={installations} installationsTotal={list.total} />
  </ColumnBrowserColumn>
}
