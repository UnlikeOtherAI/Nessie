import { useTranslation } from 'react-i18next'
import { Icon } from '../primitives/icons'

/** Shared by admission and frame bootstrap so connecting never jumps between corners. */
export const SiteAgentLoading = () => {
  const { t } = useTranslation('common')
  return <div className="flex min-h-0 flex-1 items-center justify-center bg-[color:var(--main)] p-3">
    <p className="flex items-center gap-2 text-sm text-[color:var(--tx2)]" role="status">
      <span aria-hidden className="animate-spin motion-reduce:animate-none"><Icon name="loader" size="sm" /></span>
      {t('siteAgent.connecting')}
    </p>
  </div>
}
