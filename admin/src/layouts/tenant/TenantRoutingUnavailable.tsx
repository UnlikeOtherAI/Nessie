import { useTranslation } from 'react-i18next'

import { EntryRetryButton } from '../../components/primitives/EntryRetryButton'
import { EntryRefusal } from '../../components/primitives/EntryCard'

/** The address could not be resolved at all, so no router exists to show anything else. */
export const TenantRoutingUnavailable = ({ retry }: { retry: () => void | Promise<void> }) => {
  const { t: common } = useTranslation('common')
  return (
    <EntryRefusal message={common('forms.accessUnavailable')}>
      <EntryRetryButton retry={retry} />
    </EntryRefusal>
  )
}
