import type { ComponentProps } from 'react'
import { Textarea } from '../../../shared/FormControls'

type TaskCommentInputProps = Omit<ComponentProps<typeof Textarea>, 'onChange'> & {
  onChange: (text: string) => void
  onSubmitShortcut: () => void
}

/** Comment creation and edits share the same plain, compact input. */
export const TaskCommentInput = ({ onChange, onSubmitShortcut, ...props }: TaskCommentInputProps) => (
  <Textarea
    className="min-h-16 resize-y"
    onChange={(event) => onChange(event.target.value)}
    onKeyDown={(event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        onSubmitShortcut()
      }
    }}
    rows={2}
    size="compact"
    {...props}
  />
)
