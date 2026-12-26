import type { ReactNode } from 'react'

/**
 * One helper on a card: its portrait, its name and its job with the one thing
 * to do with it beside them (`action`), then an optional sentence, what it has
 * been allowed to do (`extra`), and the quieter things at the foot.
 */
export const HelperCard = ({ about, action, chip, extra, foot, job, name, portrait, testId }: {
  about?: string
  action: ReactNode
  chip?: string
  extra?: ReactNode
  foot?: ReactNode
  job: string
  name: string
  portrait: ReactNode
  testId: string
}) => (
  <li className="family-helper-card" data-testid={testId}>
    <div className="family-helper-card-head">
      {portrait}
      <div className="family-helper-card-names">
        <h3 className="family-helper-card-name">{name}</h3>
        <p className="family-helper-card-job">{job}</p>
      </div>
      {action}
    </div>
    {about ? <p className="family-helper-card-about">{about}</p> : null}
    {extra}
    {chip || foot ? (
      <div className="family-helper-card-foot">
        {chip ? <span className="family-helper-chip">{chip}</span> : null}
        {foot}
      </div>
    ) : null}
  </li>
)
