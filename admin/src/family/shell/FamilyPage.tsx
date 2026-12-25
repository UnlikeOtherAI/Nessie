import type { ReactNode } from 'react'
import { ScreenHeader, type ScreenHeaderProps } from '../../components/shared/ScreenHeader'

/**
 * The frame every family screen is drawn in: the one `ScreenHeader` (its title
 * is the screen's `<h1>`, it carries the shared Back doorway and publishes the
 * screen to the native bar), then the content.
 */
export const FamilyPage = ({ actions, children, eyebrow, subtitle, title }: {
  actions?: ScreenHeaderProps['actions']
  children?: ReactNode
  /** A quiet line over the title: the day, on Home. */
  eyebrow?: string
  subtitle?: string
  title: string
}) => (
  <div className="family-page">
    <ScreenHeader actions={actions} eyebrow={eyebrow} subtitle={subtitle} title={title} />
    <div className="family-page-body">{children}</div>
  </div>
)
