import { readNativeShellInfo } from '../../lib/native-shell'
import { useEffect, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PageHeaderActionMenu } from '../../components/shared/PageHeaderActionMenu'
import { toPublishedBar } from '../../components/shared/screen-bar-actions'
import { useMainNavigation } from './useMainNavigation'
import { useNavLabel } from '../../navigation/useNavLabel'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { NavigationItemIcon } from '../../components/shared/NavigationItemIcon'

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
  const navLabel = useNavLabel()
  const navigation = usePhoneNavigation()
  const location = useLocation()
  const items = useMainNavigation()
  const platform = native ? readNativeShellInfo()?.platform : 'browser'
  // Installed wrappers own four fixed tabs and reach Finance through Clients.
  // Browser tabs use the filtered order.
  const sections = native && !readNativeShellInfo()?.navigationTabs
    ? items.filter(item => !['channels', 'comms', 'finance', 'projects', 'knowledge'].includes(item.id))
    : items.slice(4)
  const published = toPublishedBar({ title: '', leading: null, onBack: null, navigate: () => {},
    actions: sections.map((item) => ({
      id: item.id, priority: 10, label: navLabel(item.id, item.label), kind: 'link', href: item.to,
      icon: item.id === 'search' ? 'search' : 'settings', selected: item.isActive(location.pathname),
    })) })
  useEffect(() => { onClose() }, [location.key, onClose])
  useEffect(() => {
    window.addEventListener('resize', onClose)
    return () => window.removeEventListener('resize', onClose)
  }, [onClose])
  const actions = published.bar.items.map((action, index) => ({ ...action,
    leading: <span className="tab-navigation-menu-icon">
      {sections[index]?.project ? <NavigationItemIcon item={sections[index]} size={native ? 24 : 22} />
        : sections[index]?.icon({ className: 'h-full w-full' })}
    </span> }))
  return <PageHeaderActionMenu actions={actions} anchorRef={anchorRef} id={id}
    className={`tab-navigation-menu tab-navigation-menu-${platform}`}
    label={t('navigation.more')} open={open} onClose={onClose} placement="top-end" onSelect={(selectedId) => {
      const section = sections.find((item) => item.id === selectedId)
      if (!section) return
      onClose()
      navigation?.selectTab(section.to)
    }} />
}
