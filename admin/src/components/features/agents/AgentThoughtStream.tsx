import { SectionLabel } from '../../primitives/SectionLabel';
import { useTranslation } from 'react-i18next';

export const AgentThoughtStream = () => {
  const { t } = useTranslation('agents')
  return (
    <div className="rounded-xl border border-dashed border-[color:var(--sep)] bg-[var(--overlay-weak)] p-4">
      <SectionLabel>{t('thoughtStream.title')}</SectionLabel>
      <p className="mt-3 text-sm leading-6 text-[color:var(--tx2)]">
        {t('thoughtStream.unavailable')}
      </p>
    </div>
  )
}
