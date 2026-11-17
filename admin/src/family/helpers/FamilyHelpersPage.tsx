import { useTranslation } from 'react-i18next'
import { FamilyEmptyState, FamilyPage } from '../shell'

/** A placeholder until this section is built: its title and what will be here. */
export const FamilyHelpersPage = () => {
  const { t } = useTranslation('family-helpers')
  return (
    <FamilyPage title={t('title')}>
      <FamilyEmptyState body={t('placeholder')} />
    </FamilyPage>
  )
}
