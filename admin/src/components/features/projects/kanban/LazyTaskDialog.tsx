import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { Skeleton } from '../../../primitives/Skeleton'
import { Dialog } from '../../../shared/Dialog'
import type { TaskDialogProps } from './TaskDialog'

const TaskDialogContent = lazy(() => import('./TaskDialog').then((module) => ({ default: module.TaskDialog })))

/** Every ticket doorway uses the same dialog; closed dialogs load no editing code. */
export const TaskDialog = (props: TaskDialogProps) => {
  const { t } = useTranslation('projects')
  if (!props.open) return null
  return (
    <Suspense fallback={(
      <Dialog onClose={props.onClose} open size="xl" title={t(props.task ? 'taskDialog.details' : 'taskDialog.newTask')}>
        <Skeleton className="p-4" variant="detail" />
      </Dialog>
    )}>
      <TaskDialogContent {...props} />
    </Suspense>
  )
}
