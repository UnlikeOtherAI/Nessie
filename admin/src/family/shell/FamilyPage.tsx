import type { ReactNode } from 'react'
import { ScreenHeader, type ScreenHeaderProps } from '../../components/shared/ScreenHeader'

/**
 * The frame every family screen is drawn in: the one `ScreenHeader` (its title
 * is the screen's `<h1>`, it carries the shared Back doorway and publishes the
 * screen to the native bar), then the content on the family's paper.
 */
export const FamilyPage = ({ actions, children, subtitle, title }: {
  actions?: ScreenHeaderProps['actions']
  children?: ReactNode
  subtitle?: string
  title: string
}) => (
  <div className="family-page">
    <ScreenHeader actions={actions} subtitle={subtitle} title={title} />
    <div className="family-page-body">{children}</div>
  </div>
)
