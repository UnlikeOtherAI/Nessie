import { useTranslation } from 'react-i18next'
import { FamilyEmptyState, FamilyPage } from '../shell'

/** A placeholder until this section is built: its title and what will be here. */
export const FamilyCalendarPage = () => {
  const { t } = useTranslation('family-calendar')
  return (
    <FamilyPage title={t('title')}>
      <FamilyEmptyState body={t('placeholder')} />
    </FamilyPage>
  )
}
