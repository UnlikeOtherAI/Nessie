import { useTranslation } from 'react-i18next'
import type { NavSectionId, WorkNavSectionId } from './nav-items'

/** The rail and phone tab bar read the same translated section names. */
export const useNavLabel = (): ((id: NavSectionId | `project:${string}`, label?: string) => string) => {
  const { t } = useTranslation('shell')
  const labels: Record<WorkNavSectionId, string> = {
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
  // A project shortcut and a family section carry their own translated label.
  return (id, label) => id.startsWith('project:') || id.startsWith('family-')
    ? label ?? '' : labels[id as WorkNavSectionId]
}
