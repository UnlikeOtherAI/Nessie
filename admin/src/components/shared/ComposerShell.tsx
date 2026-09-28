import { useState, type FocusEvent, type FormEvent, type ReactNode } from 'react'

type ComposerShellProps = {
  children: ReactNode
  expandedByContent: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

/** Shared message composer frame: focus and staged content expand the same shell. */
export const ComposerShell = ({ children, expandedByContent, onSubmit }: ComposerShellProps) => {
  const [focused, setFocused] = useState(false)
  const handleBlur = (event: FocusEvent<HTMLFormElement>) => {
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    if (!next && !document.hasFocus()) return
    setFocused(false)
  }
  return (
    <form
      className="admin-compose"
      data-expanded={focused || expandedByContent ? 'true' : 'false'}
      onBlur={handleBlur}
      onFocus={() => setFocused(true)}
      onSubmit={onSubmit}
    >
      {children}
    </form>
  )
}
