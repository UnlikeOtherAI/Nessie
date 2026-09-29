import { useState, type FocusEvent, type FormEvent, type ReactNode } from 'react'

type ComposerShellProps = {
  children: ReactNode
  /** A surface's own look on the one frame, as a class `styles.css` owns. */
  className?: string
  expandedByContent: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  /** `note`: what is written here stays inside the team, and the frame says so. */
  tone?: 'note'
}

/** Shared message composer frame: focus and staged content expand the same shell. */
export const ComposerShell = ({ children, className, expandedByContent, onSubmit, tone }: ComposerShellProps) => {
  const [focused, setFocused] = useState(false)
  const handleBlur = (event: FocusEvent<HTMLFormElement>) => {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    if (!next && !document.hasFocus()) return
    setFocused(false)
  }
  return (
    <form
      className={className ? `admin-compose ${className}` : 'admin-compose'}
      data-expanded={focused || expandedByContent ? 'true' : 'false'}
      data-tone={tone}
      onBlur={handleBlur}
      onFocus={() => setFocused(true)}
      onSubmit={onSubmit}
    >
      {children}
    </form>
  )
}
