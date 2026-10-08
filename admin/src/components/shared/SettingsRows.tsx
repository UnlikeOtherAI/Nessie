import type { ReactNode } from 'react'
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
  layout?: 'responsive' | 'compact-action'
  title: ReactNode
}) => (
  <div className={`settings-row${layout === 'compact-action' ? ' settings-row-compact-action' : ''}`}>
    <div className="settings-row-copy">
      <div className="settings-row-title">{title}</div>
      {description ? <p className="settings-row-description">{description}</p> : null}
    </div>
    <div className="settings-row-control">{children}</div>
  </div>
)
