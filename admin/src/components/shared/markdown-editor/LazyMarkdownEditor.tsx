import { lazy, Suspense } from 'react'
import { SkeletonBlock } from '../../primitives/Skeleton'
import type { MarkdownEditorProps } from './MarkdownEditor'

const MarkdownEditorContent = lazy(() => import('./MarkdownEditor').then((module) => ({ default: module.MarkdownEditor })))

/** Load the rich editor only after a person opens a field for editing. */
export const MarkdownEditor = (props: MarkdownEditorProps) => (
  <Suspense fallback={<SkeletonBlock className="h-32 w-full" />}>
    <MarkdownEditorContent {...props} />
  </Suspense>
)
