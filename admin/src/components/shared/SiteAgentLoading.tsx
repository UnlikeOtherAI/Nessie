import { useTranslation } from 'react-i18next'
import { Skeleton } from '../primitives/Skeleton'

/** Shared by admission and frame bootstrap. */
export const SiteAgentLoading = () => {
  const { t } = useTranslation('common')
  return <div className="min-h-0 flex-1 bg-[color:var(--main)] p-3">
    <Skeleton label={t('siteAgent.connecting')} variant="feed" />
  </div>
}
