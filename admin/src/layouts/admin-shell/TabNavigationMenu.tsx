import { useEffect, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PageHeaderActionMenu } from '../../components/shared/PageHeaderActionMenu'
import { toPublishedBar } from '../../components/shared/screen-bar-actions'
import { useMainNavigation } from './useMainNavigation'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { readNativeShellInfo } from '../../lib/native-shell'

import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'

type Props = {
  anchorRef: RefObject<HTMLButtonElement | null>
  id?: string
  onClose: () => void
  open: boolean
  native?: boolean
}

/** iPhone and narrow phone browsers share the same section overflow menu. */
export const TabNavigationMenu = ({ anchorRef, id, onClose, open, native = false }: Props) => {
  const { t } = useTranslation('shell')
  const openRoute = useOpenRoute()
  const navigation = usePhoneNavigation()
  const location = useLocation()
  const items = useMainNavigation()
  // Installed wrappers own four fixed tabs and reach Finance through Clients.
  // Browser tabs use the filtered order.
  const nativeDirectIds = new Set(items.filter(item => !['finance', 'dev'].includes(item.id))
    .slice(0, 4).map(item => item.id))
  const sections = native
    ? readNativeShellInfo()?.projectShortcuts
      ? items.filter(item => item.id !== 'finance' && !nativeDirectIds.has(item.id))
      : items.filter(item => !['channels', 'comms', 'finance', 'projects', 'knowledge'].includes(item.id))
    : items.slice(4)
  const published = toPublishedBar({ title: '', leading: null, onBack: null, navigate: () => {},
    actions: sections.map((item) => ({
      id: item.id, priority: 10, label: item.label, kind: 'link', href: item.to,
      icon: item.id === 'search' ? 'search' : 'settings', selected: item.isActive(location.pathname),
    })) })
  useEffect(() => { onClose() }, [location.key, onClose])
  useEffect(() => {
    window.addEventListener('resize', onClose)
    return () => window.removeEventListener('resize', onClose)
  }, [onClose])
  const actions = published.bar.items.map((action, index) => ({ ...action, leading: sections[index]?.icon({}) }))
  return <PageHeaderActionMenu actions={actions} anchorRef={anchorRef} id={id}
    label={t('navigation.more')} open={open} onClose={onClose} placement="top-end" onSelect={(selectedId) => {
      const section = sections.find((item) => item.id === selectedId)
      if (!section) return
      onClose()
      if (section.sectionId) navigation?.selectTab(section.to); else void openRoute(section.to)
    }} />
}
