import { useMemo } from 'react'
import { isAdminRole } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from './auth-session-context'
import { NAV_ITEMS, type NavigationItem } from '../navigation/nav-items'
import { sectionAnswer, sectionFeatureEnabled, type SectionAnswer } from '../navigation/section-feature-flags'
import { useProjectShortcuts } from '../facades/projects/shortcuts'
import { useSafeKeeper } from '../facades/projects/safe-keeper'
import { useTeamInterface } from '../facades/team/interface'
import { orderedNavigation } from '../navigation/section-order'
import { familyAddressOf } from '../navigation/family-addresses'
import { familyNavItems } from '../navigation/family-nav-items'
import {
  FAMILY_HOME_PATH,
  familySectionOf,
  familySectionVisible,
  familyViewer,
  isFamilySurfaceSection,
} from '../navigation/family-sections'

const WORK_HOME_PATH = '/channels'

export const useSectionFeatures = () => {
  const { me } = useAuthSession()
  const family = useTeamInterface() === 'family'
  // Only a family reads the family words, so a work session never loads them.
  const { t } = useTranslation(family ? 'family-shell' : 'shell', { useSuspense: false })
  const isSuperAdmin = me?.user.superAdmin === true
  const tables = me?.features?.tables === true
  const keepsSafe = useSafeKeeper(family && me?.context.supervised !== true
    && !(me?.user.roleIds.some(isAdminRole) ?? false))
  const { parent, supervised } = familyViewer(me)
  const order = me?.context.teamId ? me.user.preferences?.navigationSections?.[me.context.teamId] : undefined
  const { projects } = useProjectShortcuts()
  return useMemo(() => {
    // The menu shows the Safe once membership of the parents' project is known;
    // its address is let through while that read is on its way, and the page
    // waits on the same read (`useSafeProject`) before drawing anything.
    const current = { keepsSafe: keepsSafe === true, parent, supervised }
    const reaching = { keepsSafe: keepsSafe !== false, parent, supervised }
    if (family) {
      // A family opens its own sections, each to the people it is for.
      const enabled = (section: string | null | undefined) => {
        const entry = familySectionOf(section)
        return entry !== null && familySectionVisible(entry, reaching)
      }
      return {
        enabled,
        answer: (section: string | null | undefined): SectionAnswer => enabled(section) ? 'open' : 'redirect',
        home: FAMILY_HOME_PATH,
        // A work address a family meets opens its own screen; anything else lands on Home.
        landingFor: (address: { pathname: string; search?: string }) => familyAddressOf(address) ?? FAMILY_HOME_PATH,
        items: familyNavItems(current, (id) => t(`sections.${id}`)) as NavigationItem[],
      }
    }
    const admission = { isSuperAdmin, features: { tables } }
    // A family's section opened in a work team is sent home, like a preview this person may not see.
    const answer = (section: string | null | undefined): SectionAnswer =>
      isFamilySurfaceSection(section) ? 'redirect' : sectionAnswer(section, admission)
    return {
      enabled: (section: string | null | undefined) => answer(section) === 'open',
      answer,
      home: WORK_HOME_PATH,
      landingFor: () => WORK_HOME_PATH,
      items: orderedNavigation<NavigationItem>([
        ...NAV_ITEMS.filter(item => sectionFeatureEnabled(item.id, admission)),
        ...projects.map(project => ({
          id: `project:${project.id}` as const, section: 'projects' as const,
          label: project.name, to: `/projects/${project.id}`, icon: NAV_ITEMS.find(item => item.id === 'projects')!.icon,
          project: { avatarAttachmentId: project.avatarAttachmentId, avatarEmoji: project.avatarEmoji },
          isActive: (path: string) => path === `/projects/${project.id}` || path.startsWith(`/projects/${project.id}/`),
        })),
      ], order).map((item, _, all) => item.id === 'projects' ? { ...item,
        isActive: (path: string) => item.isActive(path) && !all.some(shortcut => shortcut.section === 'projects' && shortcut.isActive(path)),
      } : item),
    }
  }, [family, isSuperAdmin, keepsSafe, order, parent, projects, supervised, t, tables])
}
