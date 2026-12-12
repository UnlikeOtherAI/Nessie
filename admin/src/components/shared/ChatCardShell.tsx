import type { ReactNode } from 'react'

/**
 * Shared paper and text colors for posted cards, previews and inline answers.
 */
export const ChatCardShell = ({
  children,
  className = '',
  testId,
}: {
  children: ReactNode
  className?: string
  testId?: string
}) => (
  <section
    className={`chat-card${className ? ` ${className}` : ''}`}
    data-theme="daylight"
    {...(testId ? { 'data-testid': testId } : {})}
  >
    {children}
  </section>
)
