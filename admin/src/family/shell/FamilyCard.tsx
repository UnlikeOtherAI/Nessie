import type { ReactNode } from 'react'

/** A white card with the family's large radius; `title` becomes its heading. */
export const FamilyCard = ({ action, children, className, title }: {
  action?: ReactNode
  children?: ReactNode
  className?: string
  title?: string
}) => (
  <section className={['family-card', className].filter(Boolean).join(' ')}>
    {title ? <h2 className="family-card-title">{title}{action}</h2> : null}
    {children}
  </section>
)
