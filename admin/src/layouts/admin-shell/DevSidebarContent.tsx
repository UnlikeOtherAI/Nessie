import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { buildDevMenuModel, DEV_FOLDS, DEV_STARTS_FOLDED, T3_GROUP_FOLD } from '../../components/features/dev/buildDevMenuModel'
import { type SidebarMenuExpansionController } from '../../components/shared/sidebar-menu'
import { ExecutorSessionCatalog } from '../../components/features/executors/ExecutorSessionCatalog'
import { useDevWork } from '../../facades/dev/hooks'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useComputerNavigation } from '../../facades/executors/navigation'
import { useT3Folds } from '../../hooks/useT3Folds'
import { useCookieBackedSidebarSections } from './useCookieBackedSidebarSections'

/** Dev's pages and tickets, then the same session catalog the owning pages use. */
export const DevSidebarContent = ({ pathname }: { pathname: string }) => {
  const { t } = useTranslation('dev')
  const layout = useNavigationLayout()
  const work = useDevWork('open')
  const executors = useComputerNavigation()
  const cookieName = useCallback((id: string) => `devMenuCollapsed-${id.replace(/^group:/, '')}`, [])
  const { collapsedSections, toggleSection } = useCookieBackedSidebarSections(
    DEV_FOLDS, cookieName, id => DEV_STARTS_FOLDED.includes(id),
  )
  const [dynamicCollapsed, setDynamicCollapsed] = useState<Record<string, boolean>>({})
  const t3Folds = useT3Folds('menu')
  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => DEV_FOLDS.includes(id)
      ? !collapsedSections[id]
      : id.startsWith(T3_GROUP_FOLD) ? t3Folds.isOpen(id, fallback)
      : (id in dynamicCollapsed ? !dynamicCollapsed[id] : fallback),
    toggle: (id, expanded) => {
      if (DEV_FOLDS.includes(id)) toggleSection(id)
      else if (id.startsWith(T3_GROUP_FOLD)) t3Folds.setOpen(id, !expanded, true)
      else setDynamicCollapsed(prev => ({ ...prev, [id]: expanded }))
    },
  }), [collapsedSections, dynamicCollapsed, t3Folds, toggleSection])
  const model = buildDevMenuModel({
    currentPath: pathname,
    t,
    // A list that failed to load leaves the pages reachable; the Work page itself says what went wrong.
    work: work.isPending ? { label: t('work.loading'), status: 'loading' }
      : { items: work.data?.items ?? [], status: 'ready' },
    workPath: layout === 'split' ? '/dev' : '/dev/work',
  })
  return (
    <ExecutorSessionCatalog home="dev"
      sidebar={{ expansion: controller, model, hasComputers: (executors.data ?? []).length > 0 }} />
  )
}
