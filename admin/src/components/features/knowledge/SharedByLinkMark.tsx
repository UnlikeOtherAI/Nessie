import { useTranslation } from 'react-i18next'

export const SharedByLinkMark = () => {
  const { t } = useTranslation('knowledgeContent')
  return <span className="shrink-0 text-xs text-[color:var(--tx2)]">{t('publicLinks.shared')}</span>
}
