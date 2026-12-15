import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { HelperPortrait } from './HelperPortrait'
import type { FamilyHelperName } from './assets'

/**
 * Nothing here yet: a helper's portrait, an optional heading, one sentence and
 * an optional action, centred on a card.
 */
export const FamilyEmptyState = ({ action, body, helper = 'nessie', title }: {
  action?: ReactNode
  body: string
  helper?: FamilyHelperName
  title?: string
}) => {
  const { t } = useTranslation('family-shell')
  return (
    <div className="family-empty">
      <HelperPortrait helper={helper} label={t(`helpers.${helper}`)} size={96} />
      {title ? <h2 className="family-empty-title">{title}</h2> : null}
      <p className="family-empty-body">{body}</p>
      {action}
    </div>
  )
}
