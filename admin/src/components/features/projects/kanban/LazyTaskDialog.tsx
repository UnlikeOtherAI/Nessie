import { lazy, Suspense } from 'react'
import type { TaskDialogProps } from './TaskDialog'

const TaskDialogContent = lazy(() => import('./TaskDialog').then((module) => ({ default: module.TaskDialog })))

/** Every ticket doorway uses the same dialog; closed dialogs load no editing code. */
export const TaskDialog = (props: TaskDialogProps) => props.open ? (
  <Suspense fallback={null}>
    <TaskDialogContent {...props} />
  </Suspense>
) : null
