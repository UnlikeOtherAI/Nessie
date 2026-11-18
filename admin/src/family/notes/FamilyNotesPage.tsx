import { useTranslation } from 'react-i18next'
import { FamilyEmptyState, FamilyPage } from '../shell'

/** A placeholder until this section is built: its title and what will be here. */
export const FamilyNotesPage = () => {
  const { t } = useTranslation('family-notes')
  return (
    <FamilyPage title={t('title')}>
      <FamilyEmptyState body={t('placeholder')} />
    </FamilyPage>
  )
}
