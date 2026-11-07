import { readNativeShellInfo } from '../../lib/native-shell'
import { useEffect, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { PageHeaderActionMenu } from '../../components/shared/PageHeaderActionMenu'
import { toPublishedBar } from '../../components/shared/screen-bar-actions'
import { useSectionFeatures } from '../../providers/useSectionFeatures'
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
  const { items } = useSectionFeatures()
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
  const actions = published.bar.items.map(action => {
    const item = sections.find(section => section.id === action.id)
    return item?.project ? { ...action, iconContent: <NavigationItemIcon item={item} size={16} /> } : action
  })
  return <PageHeaderActionMenu actions={actions} anchorRef={anchorRef} id={id}
    label={t('navigation.more')} open={open} onClose={onClose} placement="top-end" onSelect={(selectedId) => {
      const section = sections.find((item) => item.id === selectedId)
      if (!section) return
      onClose()
      navigation?.selectTab(section.to)
    }} />
}
