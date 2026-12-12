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
  /** The row's control; `null` for a row that only states something. */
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
    {children === null || children === undefined ? null : <div className="settings-row-control">{children}</div>}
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
  replace,
  testId,
  title,
  to,
}: {
  description?: ReactNode
  leading?: ReactNode
  /** For a row that changes what this page shows rather than leaving it: no history entry. */
  replace?: boolean
  testId?: string
  title: ReactNode
  to: string
}) => (
  <Link className="settings-row settings-row-compact-action settings-row-link" data-testid={testId}
    replace={replace} to={to}>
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

/**
 * A picture a person can replace — their photo, a team's image, the company
 * logo. The picture leads the row at one size with what it is and which files
 * it takes beside it, and its actions sit at the row's end like any other
 * setting's control, so the three places that change a picture read alike.
 */
export const SettingsMediaRow = ({
  actions,
  children,
  description,
  media,
  title,
}: {
  actions?: ReactNode
  /** Feedback under the words: an error, a saved notice. */
  children?: ReactNode
  description?: ReactNode
  media: ReactNode
  title: ReactNode
}) => (
  <div className="settings-row settings-row-media">
    <div className="settings-row-media-preview">{media}</div>
    <div className="settings-row-copy">
      <div className="settings-row-title">{title}</div>
      {description ? <p className="settings-row-description">{description}</p> : null}
      {children}
    </div>
    {actions ? <div className="settings-row-control">{actions}</div> : null}
  </div>
)
