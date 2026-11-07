import { useMemo } from 'react'
import { useAuthSession } from '../providers/auth-session-context'
import { NAV_ITEMS } from './nav-items'
import { sectionFeatureEnabled } from './section-feature-flags'

export const useSectionFeatures = () => {
  const isSuperAdmin = useAuthSession().me?.user.superAdmin === true
  return useMemo(() => ({
    enabled: (section: string | null | undefined) => sectionFeatureEnabled(section, isSuperAdmin),
    items: NAV_ITEMS.filter(item => sectionFeatureEnabled(item.id, isSuperAdmin)),
  }), [isSuperAdmin])
}
