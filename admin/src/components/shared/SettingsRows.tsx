import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../primitives/icons'
import { Card } from './Card'

export const SettingsGroup = ({
  children,
  description,
  title,
}: {
  children: ReactNode
  description?: ReactNode
  title: ReactNode
}) => (
  <section className="settings-group">
    <div className="settings-group-heading">
      <h2>{title}</h2>
      {description ? <p>{description}</p> : null}
    </div>
    <Card as="div" className="settings-group-rows" variant="section">{children}</Card>
  </section>
)

export const SettingsRow = ({
  children,
  description,
  layout = 'responsive',
  title,
}: {
  children: ReactNode
  description?: ReactNode
  /**
   * `stacked` puts the control under the row's words at the row's full width,
   * for a choice that is shown rather than named — a strip of previews.
   */
  layout?: 'responsive' | 'compact-action' | 'stacked'
  title: ReactNode
}) => (
  <div className={`settings-row${layout === 'compact-action' ? ' settings-row-compact-action'
    : layout === 'stacked' ? ' settings-row-stacked' : ''}`}>
    <div className="settings-row-copy">
      <div className="settings-row-title">{title}</div>
      {description ? <p className="settings-row-description">{description}</p> : null}
    </div>
    <div className="settings-row-control">{children}</div>
  </div>
)

/**
 * A settings row that is the way into another page. The whole row is the link
 * and ends in a chevron, as a clickable list row does — never a row with an
 * "Open" button parked at its end, which makes the label look like a setting
 * and the button like its value.
 */
export const SettingsLinkRow = ({
  description,
  leading,
  title,
  to,
}: {
  description?: ReactNode
  leading?: ReactNode
  title: ReactNode
  to: string
}) => (
  <Link className="settings-row settings-row-compact-action settings-row-link" to={to}>
    {leading ? <span className="settings-row-leading">{leading}</span> : null}
    <span className="settings-row-copy">
      <span className="settings-row-title block">{title}</span>
      {description ? <span className="settings-row-description block">{description}</span> : null}
    </span>
    <span aria-hidden="true" className="settings-row-control">
      <Icon name="chevronRight" size="sm" />
    </span>
  </Link>
)
