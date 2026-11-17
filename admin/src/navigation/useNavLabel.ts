import { useTranslation } from 'react-i18next'
import type { NavSectionId } from './nav-items'

/** The rail and phone tab bar read the same translated section names. */
export const useNavLabel = (): ((id: NavSectionId | `project:${string}`, label?: string) => string) => {
  const { t } = useTranslation('shell')
  const labels: Record<NavSectionId, string> = {
    channels: t('navigation.channels'),
    comms: t('navigation.comms'),
    projects: t('navigation.projects'),
    finance: t('navigation.finance'),
    dev: t('navigation.dev'),
    knowledge: t('navigation.knowledgeRail'),
    tables: t('navigation.tables'),
    admin: t('navigation.admin'),
    search: t('navigation.search'),
  }
  return (id, label) => id.startsWith('project:') ? label ?? '' : labels[id as NavSectionId]
}
