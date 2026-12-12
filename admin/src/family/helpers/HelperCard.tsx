import type { ReactNode } from 'react'

/**
 * One helper on a card, in the family look (`mockups/g-store.html`): its
 * portrait, its name, its job in a few words, an optional sentence and chip,
 * what it has been allowed to do (`extra`), and the card's actions at the foot.
 */
export const HelperCard = ({ about, actions, chip, extra, job, name, portrait, testId }: {
  about?: string
  actions: ReactNode
  chip?: string
  extra?: ReactNode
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
    </div>
    {about ? <p className="family-helper-card-about">{about}</p> : null}
    {extra}
    <div className="family-helper-card-foot">
      {chip ? <span className="family-helper-chip">{chip}</span> : null}
      <div className="family-helper-card-actions">{actions}</div>
    </div>
  </li>
)
