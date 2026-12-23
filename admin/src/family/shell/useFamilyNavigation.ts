import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAttentionSummary } from '../../facades/alerts/summary'
import { familyNavItem, familyPhoneTabs } from '../../navigation/family-nav-items'
import { FAMILY_SECTIONS, familyViewer, presentationOf } from '../../navigation/family-sections'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import type { NavigationItem } from '../../navigation/nav-items'
import { useAuthSession } from '../../providers/auth-session-context'
import { useSectionFeatures } from '../../providers/useSectionFeatures'
import { useFamilyChats } from '../chat/useFamilyChats'

const ME = FAMILY_SECTIONS.find((entry) => entry.id === 'me')!

/**
 * The family's navigation items, split for the rail, the phone tab bar and
 * its More sheet, in the order of the person's presentation
 * (`FAMILY_NAVIGATION`). The items are the same list the native tab bridge
 * publishes, so web and native agree on what the person may open. `counts`
 * says what waits where: unread alerts on Home, where For you lists them, and
 * unread messages on Chat, as its list counts them.
 */
export const useFamilyNavigation = () => {
  const { items } = useSectionFeatures()
  const { me } = useAuthSession()
  const { t } = useTranslation('family-shell')
  const navigation = usePhoneNavigation()
  const open = useOpenRoute()
  const viewer = familyViewer(me)
  const alerts = useAttentionSummary().data?.unreadCount ?? 0
  const unread = useFamilyChats().chats.reduce((sum, chat) => sum + chat.unreadCount, 0)
  const presentation = presentationOf(viewer)
  // A young child's Home has no For you, so nothing there to count.
  const counts = useMemo<ReadonlyMap<string, number>>(
    () => new Map([['family-home', presentation === 'young' ? 0 : alerts], ['family-chat', unread]]),
    [alerts, presentation, unread])
  const tabCount = familyPhoneTabs(viewer)
  // A section is selected through the shared tab ledger: reselecting the
  // active one returns to its root, and switching follows the same
  // pop/replace/push rules as the work tab bar and the native tabs.
  const select = useCallback((item: NavigationItem) => {
    if (navigation) navigation.selectTab(item.to)
    else open(item.to)
  }, [navigation, open])
  // Me is always behind the person's picture, also where their presentation lists it nowhere.
  const picture = useMemo(
    () => items.find((item) => item.id === 'family-me') ?? (familyNavItem(ME, t('sections.me')) as NavigationItem),
    [items, t],
  )
  return {
    counts,
    more: items.slice(tabCount),
    picture,
    presentation,
    rail: items.filter((item) => item.id !== 'family-me'),
    select,
    tabs: items.slice(0, tabCount),
  }
}
