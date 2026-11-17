import type { ReactNode } from 'react'

/**
 * The frame every family screen is drawn in: its title as the page's one
 * `<h1>` (the navigation settle reads it), an optional line under it, actions
 * on the right, then the content on the family's paper.
 */
export const FamilyPage = ({ actions, children, subtitle, title }: {
  actions?: ReactNode
  children?: ReactNode
  subtitle?: ReactNode
  title: string
}) => (
  <div className="family-page">
    <header className="family-page-header">
      <div>
        <h1 className="family-page-title">{title}</h1>
        {subtitle ? <p className="family-page-subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="family-page-actions">{actions}</div> : null}
    </header>
    {children}
  </div>
)
