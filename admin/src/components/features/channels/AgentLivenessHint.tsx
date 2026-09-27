import { useTranslation } from 'react-i18next'

export const AgentLivenessHint = () => {
  const { t } = useTranslation('channels')
  return (
    <div
      className="flex items-center gap-2 py-1 pl-12 pr-5 text-xs text-[color:var(--tx3)]"
      data-testid="liveness-hint"
      role="status"
    >
      <span>{t('messageFeed.waiting')}</span>
      <span aria-hidden="true" className="liveness-dots"><span /><span /><span /></span>
    </div>
  )
}
